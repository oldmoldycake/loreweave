import uuid
from datetime import datetime

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, Media, User, World, WorldMap, WorldMember
from app.services import calendar_store  # as a module: it imports this one too
from app.services.entity_types import seed_builtin_types
from app.services.media import image_version
from app.services.relationship_types import seed_builtin_relationship_types
from app.services.slugs import slugify_key

# Covers reuse the maps declared-type set (JPEG/PNG/WebP; GIF excluded — a
# cover is a still hero image and the thumb pipeline re-encodes to WebP/JPEG).
COVER_ALLOWED_TYPES: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}

_COVER_EXT_TO_TYPE = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


class NotTheOwnerError(Exception):
    pass


class NotAMemberError(Exception):
    pass


def cover_original_key(world_id: uuid.UUID, rev: str, ext: str) -> str:
    # World-scoped (no map id): worlds/{world_id}/cover/{rev}/original.{ext}.
    # The {rev} segment exists for the same reason maps carry one — the
    # ETag stream_media_object emits is key-derived.
    return f"worlds/{world_id}/cover/{rev}/original.{ext}"


def cover_content_type(object_key: str) -> str:
    """Content-Type for a stored cover key from its extension. The World row
    stores no filename/content_type for the cover (only key + status), so
    both the private and public serve routes derive it here."""
    return _COVER_EXT_TO_TYPE.get(object_key.rsplit(".", 1)[-1], "application/octet-stream")


def cover_version(world: World) -> str | None:
    """See image_version. None without a cover."""
    if world.cover_object_key is None or world.cover_status is None:
        return None
    return image_version(world.cover_object_key, world.cover_status)


async def unique_slug(db: AsyncSession, name: str) -> str:
    base = slugify_key(name, "world")[:200]
    taken = set(
        (
            await db.scalars(
                select(World.slug).where((World.slug == base) | (World.slug.like(f"{base}-%")))
            )
        ).all()
    )
    if base not in taken:
        return base
    n = 2
    while f"{base}-{n}" in taken:
        n += 1
    return f"{base}-{n}"


async def insert_with_unique_slug(db: AsyncSession, world: World) -> None:
    """Worlds of the same name can be created at the same moment, and then both
    see the same slug free. The later one waits for the other here, fails, and
    gets the next slug. The caller commits."""
    while True:
        world.slug = await unique_slug(db, world.name)
        try:
            async with db.begin_nested():
                db.add(world)
                await db.flush()
            return
        except IntegrityError as exc:
            if "uq_worlds_slug" not in str(exc.orig):
                raise


async def create_world(db: AsyncSession, owner: User, *, name: str, description: str) -> World:
    world = World(name=name, description=description, owner_id=owner.id)
    await insert_with_unique_slug(db, world)
    db.add(WorldMember(world_id=world.id, user_id=owner.id, role="owner"))
    seed_builtin_types(db, world.id)
    seed_builtin_relationship_types(db, world.id)
    calendar_store.create_default_calendar(db, world.id)
    await db.commit()
    await db.refresh(world)
    return world


async def lock_membership(db: AsyncSession, world: World) -> None:
    """Call before changing who is in a world or what they may do. Changes
    then happen one at a time and see the current owner; otherwise someone
    could leave just as they're made the owner. Raises HTTPException 404 if the
    world has been deleted meanwhile."""
    if await db.get(World, world.id, populate_existing=True, with_for_update=True) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "World not found")


async def lock_world(
    db: AsyncSession, world_id: uuid.UUID, *, dated: bool = False, in_turn: bool = False
) -> None:
    """Call before locking anything in the world or any account. Everyone locks
    in this order, or two requests can end up waiting for each other:
    1. worlds, by id if there are several (auth.lock_worlds_of)
    2. accounts: the admins together with the one that changes, by id
       (auth.is_only_admin), or just that one
    3. everything else

    What's done `in_turn` happens one at a time: creating, duplicating, renaming
    or deleting an entity, updating its slug, and deleting an entity type, a map
    or a group of its shapes, as two of these can need the same slug, mentions,
    map shapes or old versions, and changing, switching or deleting a calendar.
    Saving dates (`dated`) waits for that, as it needs the calendars to stay as
    they are. So does publishing the world or taking it back, which a rename
    needs to know. Other saves don't."""
    await db.execute(
        select(World.id)
        .where(World.id == world_id)
        .with_for_update(read=not in_turn, key_share=not dated)
    )


async def transfer_world(
    db: AsyncSession, world: World, owner_id: uuid.UUID, new_owner_id: uuid.UUID
) -> str:
    """Returns the role `owner_id` is left with."""
    await lock_membership(db, world)
    if world.owner_id != owner_id:  # handed over a moment ago
        raise NotTheOwnerError
    rows = await db.scalars(
        select(WorldMember)
        .where(WorldMember.world_id == world.id)
        .where(WorldMember.user_id.in_([owner_id, new_owner_id]))
        .execution_options(populate_existing=True)
    )
    members = {member.user_id: member for member in rows}
    if new_owner_id not in members:
        raise NotAMemberError
    members[owner_id].role = "editor"
    members[new_owner_id].role = "owner"
    world.owner_id = new_owner_id
    await db.commit()
    return members[owner_id].role


async def delete_world(db: AsyncSession, world_id: uuid.UUID) -> list[str]:
    """Everything in the world goes with it (ON DELETE CASCADE). Returns the
    keys of its stored files, for the caller to delete: once the rows are
    gone, nothing else knows them. The locks (the world's first, which holds
    off new uploads) keep any key from being added after we've looked."""
    keys: list[str] = []
    for statement in (
        select(World.cover_object_key, World.cover_thumb_key).where(World.id == world_id),
        select(WorldMap.object_key, WorldMap.render_key, WorldMap.thumb_key).where(
            WorldMap.world_id == world_id
        ),
        select(Media.object_key, Media.thumb_key).where(Media.world_id == world_id),
    ):
        for row in (await db.execute(statement.with_for_update())).all():
            keys.extend(key for key in row if key)
    await db.execute(delete(World).where(World.id == world_id))
    await db.commit()
    return keys


async def list_worlds_for_user(
    db: AsyncSession, user: User
) -> list[tuple[World, str, int, int, datetime | None]]:
    """(world, caller's role, entity_count, hidden_entity_count,
    last_entity_edit) per world — the latter three via correlated
    subqueries so an N-world list stays a single query instead of N+1
    per-world lookups."""
    entity_count = (
        select(func.count()).where(Entity.world_id == World.id).correlate(World).scalar_subquery()
    )
    hidden_entity_count = (
        select(func.count())
        .where(Entity.world_id == World.id, Entity.hidden_from_public.is_(True))
        .correlate(World)
        .scalar_subquery()
    )
    last_entity_edit = (
        select(func.max(Entity.updated_at))
        .where(Entity.world_id == World.id)
        .correlate(World)
        .scalar_subquery()
    )
    result = await db.execute(
        select(World, WorldMember.role, entity_count, hidden_entity_count, last_entity_edit)
        .join(WorldMember, WorldMember.world_id == World.id)
        .where(WorldMember.user_id == user.id)
        .order_by(World.created_at)
    )
    return [(world, role, ec or 0, hec or 0, led) for world, role, ec, hec, led in result.all()]


async def world_stats(db: AsyncSession, world_id: uuid.UUID) -> tuple[int, int, datetime | None]:
    """(entity_count, hidden_entity_count, last_entity_edit) for a single
    world — the create/get/update routes' equivalent of the LIST endpoint's
    correlated subqueries, just as a direct query since there's only one
    world in play."""
    count, hidden_count, last_edit = (
        await db.execute(
            select(
                func.count(Entity.id),
                func.count(Entity.id).filter(Entity.hidden_from_public.is_(True)),
                func.max(Entity.updated_at),
            ).where(Entity.world_id == world_id)
        )
    ).one()
    return count or 0, hidden_count or 0, last_edit
