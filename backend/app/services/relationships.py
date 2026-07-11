import uuid

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Relationship, RelationshipTag, RelationshipType, Tag

DATE_FIELDS = (
    "start_year", "start_month", "start_day", "end_year", "end_month", "end_day",
)


def canonical_pair(
    rtype: RelationshipType, source_id: uuid.UUID, target_id: uuid.UUID
) -> tuple[uuid.UUID, uuid.UUID]:
    """Symmetric pairs are stored with source = lower UUID so the unique
    constraint catches mirror duplicates; directional pairs keep their order
    (source→target IS the forward direction)."""
    if rtype.is_symmetric and target_id < source_id:
        return target_id, source_id
    return source_id, target_id


def date_range_is_valid(dates: dict[str, int | None]) -> bool:
    """End must not precede start; comparable only when both years are set.
    Missing month/day sort as the earliest moment of their period."""
    if dates["start_year"] is None or dates["end_year"] is None:
        return True
    start = (dates["start_year"], dates["start_month"] or 0, dates["start_day"] or 0)
    end = (dates["end_year"], dates["end_month"] or 0, dates["end_day"] or 0)
    return end >= start


async def get_relationship_in_world(
    db: AsyncSession, world_id: uuid.UUID, relationship_id: uuid.UUID
) -> Relationship | None:
    return await db.scalar(
        select(Relationship).where(
            Relationship.id == relationship_id, Relationship.world_id == world_id
        )
    )


async def get_type_in_world(
    db: AsyncSession, world_id: uuid.UUID, type_id: uuid.UUID
) -> RelationshipType | None:
    return await db.scalar(
        select(RelationshipType).where(
            RelationshipType.id == type_id, RelationshipType.world_id == world_id
        )
    )


async def list_relationships(
    db: AsyncSession,
    world_id: uuid.UUID,
    *,
    entity_id: uuid.UUID | None,
    type_key: str | None,
    tag_names: list[str],
    limit: int,
    offset: int,
) -> tuple[list[Relationship], int]:
    query = (
        select(Relationship)
        .join(
            RelationshipType,
            Relationship.relationship_type_id == RelationshipType.id,
        )
        .where(Relationship.world_id == world_id)
    )
    if entity_id:
        query = query.where(
            or_(
                Relationship.source_entity_id == entity_id,
                Relationship.target_entity_id == entity_id,
            )
        )
    if type_key:
        query = query.where(RelationshipType.key == type_key)
    for name in tag_names:  # AND semantics: relationship must carry every tag
        sub = (
            select(RelationshipTag.relationship_id)
            .join(Tag, RelationshipTag.tag_id == Tag.id)
            .where(Tag.world_id == world_id, Tag.name == name)
        )
        query = query.where(Relationship.id.in_(sub))

    total = await db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = await db.scalars(
        query.order_by(RelationshipType.sort_order, Relationship.created_at)
        .limit(limit)
        .offset(offset)
    )
    return list(rows.all()), total
