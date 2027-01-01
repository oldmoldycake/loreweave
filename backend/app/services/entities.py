import uuid
from collections.abc import Iterable
from typing import Literal

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.models import Entity, EntityTag, EntityType, Media, Tag, World
from app.services.slugs import slugify_key
from app.services.worlds import lock_world

EntitySort = Literal["name", "updated"]


def _slug_base(name: str) -> str:
    return slugify_key(name, "entity")[:200]


def slug_fits(slug: str, name: str) -> bool:
    """Whether an entity of this name can have got that slug: the one made from
    the name, or that with a number behind it."""
    base = _slug_base(name)
    stem, _, number = slug.rpartition("-")
    return slug == base or (stem == base and number.isdecimal())


def free_slugs(names: Iterable[str], taken: Iterable[str]) -> list[str]:
    """One for each name that is neither taken nor given to a name before it."""
    taken = set(taken)
    slugs: list[str] = []
    numbers: dict[str, int] = {}  # the next to try, as many can share a name
    for name in names:
        base = slug = _slug_base(name)
        number = numbers.get(base, 2)
        while slug in taken:
            slug = f"{base}-{number}"
            number += 1
        numbers[base] = number
        taken.add(slug)
        slugs.append(slug)
    return slugs


async def unique_entity_slug(db: AsyncSession, world_id: uuid.UUID, name: str) -> str:
    base = _slug_base(name)
    taken = await db.scalars(
        select(Entity.slug).where(
            Entity.world_id == world_id,
            (Entity.slug == base) | (Entity.slug.like(f"{base}-%")),
        )
    )
    return free_slugs([name], taken)[0]


# Whoever gives an entity a slug does it in turn (lock_world), so nobody else
# is about to take the same one. What follows is for those who don't.
#
# Postgres blocks a concurrent INSERT that targets an uncommitted (world_id,
# slug) key rather than failing it immediately, so N racers on one name
# resolve in lockstep: the loser cohort wakes together on the winner's
# commit, re-reads the identical "taken" set, and collides on the identical
# next suffix again — one winner is eliminated per round. Worst case, N
# concurrent creates of one name need N attempts to all succeed. 10 covers
# the double-click case with margin above the 8-way concurrency this was
# verified against.
#
# Convergence relies on the app's default READ COMMITTED isolation: each
# retry's fresh SELECT must see the prior winner's now-committed slug so the
# "taken" set grows. Under REPEATABLE READ / SERIALIZABLE the re-read keeps
# the transaction's original snapshot and the loop can't converge (spurious
# 409s); SERIALIZABLE could also raise a serialization error that the
# IntegrityError catch below would not handle. Revisit this if the global
# isolation level is ever raised.
_SLUG_ATTEMPTS = 10


class SlugAllocationError(Exception):
    """Could not find a free slug within _SLUG_ATTEMPTS. Routers map this to
    409 — reaching it means sustained contention on one name, not a bug."""


async def insert_with_unique_slug(
    db: AsyncSession, entity: Entity, *, world_id: uuid.UUID, name: str
) -> None:
    """Assign a free slug and INSERT `entity`, retrying on the (world_id, slug)
    unique violation.

    `unique_entity_slug` reads the taken set and picks the next free suffix,
    so two creates of one name that don't take turns (lock_world) both see it
    free and race to the same slug. The constraint catches the loser.

    Each attempt runs in a SAVEPOINT so a violation rolls back just the failed
    INSERT, leaving the caller's transaction (and its earlier work) intact.
    Does not commit — the caller owns that.
    """
    for _ in range(_SLUG_ATTEMPTS):
        entity.slug = await unique_entity_slug(db, world_id, name)
        try:
            async with db.begin_nested():
                db.add(entity)
                await db.flush()
        except IntegrityError:
            continue  # savepoint rolled back; recompute the suffix and retry
        return
    raise SlugAllocationError(name)


async def is_visible(db: AsyncSession, entity: Entity) -> bool:
    """Whether visitors can see it. To rely on that until the commit, lock the
    world in turn (lock_world) and the entity first."""
    return not entity.hidden_from_public and bool(
        await db.scalar(select(World.published).where(World.id == entity.world_id))
    )


async def update_slug(db: AsyncSession, entity: Entity) -> None:
    """Gives the entity a slug made from its name, unless the one it has still
    fits. That alone is no edit, so `updated_at` stays. The caller has locked
    the world in turn (lock_world) and the entity, and commits.

    Do it last. From here until the commit nobody can link to the entity, unlike
    during other changes (get_entity_in_world), and whoever has to wait for that
    may have locked what the rest of a save needs.

    Like insert_with_unique_slug, it tries again if the slug is taken at that
    moment, and the rest of the save stays."""
    if slug_fits(entity.slug, entity.name):
        return
    for _ in range(_SLUG_ATTEMPTS):
        slug = await unique_entity_slug(db, entity.world_id, entity.name)
        try:
            async with db.begin_nested():
                await db.execute(
                    update(Entity)
                    .where(Entity.id == entity.id)
                    .values(slug=slug, updated_at=Entity.updated_at)
                    .execution_options(synchronize_session=False)
                )
        except IntegrityError:
            continue
        set_committed_value(entity, "slug", slug)
        return
    raise SlugAllocationError(entity.name)


async def get_type_in_world(
    db: AsyncSession, world_id: uuid.UUID, type_id: uuid.UUID
) -> EntityType | None:
    return await db.scalar(
        select(EntityType).where(EntityType.id == type_id, EntityType.world_id == world_id)
    )


async def get_entity_in_world(
    db: AsyncSession,
    world_id: uuid.UUID,
    entity_id: uuid.UUID,
    *,
    lock: Literal["exclusive", "shared"] | None = None,
) -> Entity | None:
    """A lock makes others who want to change it wait until this transaction
    is done. Links to it can still be made (that's what key_share is for).
    "shared" lets others hold it the same way at the same time: nobody can
    change or delete it, and that's all."""
    query = select(Entity).where(Entity.id == entity_id, Entity.world_id == world_id)
    if lock is not None:
        await lock_world(db, world_id)
        query = query.with_for_update(read=lock == "shared", key_share=lock == "exclusive")
    return await db.scalar(query)


async def get_entity_by_slug(
    db: AsyncSession, world_id: uuid.UUID, slug: str, *, public_only: bool = False
) -> Entity | None:
    query = select(Entity).where(Entity.world_id == world_id, Entity.slug == slug)
    if public_only:
        query = query.where(Entity.hidden_from_public.is_(False))
    return await db.scalar(query)


async def get_portrait_media_id(db: AsyncSession, entity_id: uuid.UUID) -> uuid.UUID | None:
    """Single-entity portrait lookup for callers outside `list_entities`
    (get/update) where a bulk OUTER JOIN would be overkill."""
    return await db.scalar(
        select(Media.id).where(Media.entity_id == entity_id, Media.media_role == "portrait")
    )


async def list_entities(
    db: AsyncSession,
    world_id: uuid.UUID,
    *,
    type_key: str | None,
    tag_names: list[str],
    limit: int,
    offset: int,
    sort: EntitySort = "name",
    public_only: bool = False,
) -> tuple[list[tuple[Entity, uuid.UUID | None]], int]:
    query = (
        select(Entity, Media.id)
        # The partial-unique index `uq_media_entity_portrait` (entity_id
        # WHERE media_role = 'portrait') guarantees at most one matching
        # Media row per entity, so this OUTER JOIN can't fan out rows.
        .outerjoin(Media, (Media.entity_id == Entity.id) & (Media.media_role == "portrait"))
        .where(Entity.world_id == world_id)
    )
    if public_only:
        query = query.where(Entity.hidden_from_public.is_(False))
    if type_key:
        query = query.join(EntityType, Entity.entity_type_id == EntityType.id).where(
            EntityType.key == type_key
        )
    for name in tag_names:  # AND semantics: entity must carry every tag
        sub = (
            select(EntityTag.entity_id)
            .join(Tag, EntityTag.tag_id == Tag.id)
            .where(Tag.world_id == world_id, Tag.name == name)
        )
        query = query.where(Entity.id.in_(sub))

    total = await db.scalar(select(func.count()).select_from(query.subquery())) or 0
    # A batch operation (app/api/batch.py) commits once for many entities,
    # and Postgres's now() is transaction-start time — every entity touched
    # in one batch gets an IDENTICAL updated_at (same story for duplicate
    # names). Without `Entity.id` as a stable secondary key, tied rows have
    # unspecified relative order across separate limit/offset page fetches,
    # which would duplicate or drop rows across Task 13's "load more".
    primary = Entity.updated_at.desc() if sort == "updated" else Entity.name
    rows = await db.execute(query.order_by(primary, Entity.id).limit(limit).offset(offset))
    return [(entity, portrait_id) for entity, portrait_id in rows.all()], total
