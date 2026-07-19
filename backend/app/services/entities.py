import uuid
from typing import Literal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, EntityTag, EntityType, Media, Tag
from app.services.slugs import slugify_key

EntitySort = Literal["name", "updated"]


async def unique_entity_slug(db: AsyncSession, world_id: uuid.UUID, name: str) -> str:
    base = slugify_key(name, "entity")[:200]
    taken = set(
        (
            await db.scalars(
                select(Entity.slug).where(
                    Entity.world_id == world_id,
                    (Entity.slug == base) | (Entity.slug.like(f"{base}-%")),
                )
            )
        ).all()
    )
    if base not in taken:
        return base
    n = 2
    while f"{base}-{n}" in taken:
        n += 1
    return f"{base}-{n}"


async def get_type_in_world(
    db: AsyncSession, world_id: uuid.UUID, type_id: uuid.UUID
) -> EntityType | None:
    return await db.scalar(
        select(EntityType).where(EntityType.id == type_id, EntityType.world_id == world_id)
    )


async def get_entity_in_world(
    db: AsyncSession, world_id: uuid.UUID, entity_id: uuid.UUID
) -> Entity | None:
    return await db.scalar(
        select(Entity).where(Entity.id == entity_id, Entity.world_id == world_id)
    )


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
