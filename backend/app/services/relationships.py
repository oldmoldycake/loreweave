import uuid

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models import Entity, Relationship, RelationshipTag, RelationshipType, Tag


def canonical_pair(
    rtype: RelationshipType, source_id: uuid.UUID, target_id: uuid.UUID
) -> tuple[uuid.UUID, uuid.UUID]:
    """Symmetric pairs are stored with source = lower UUID so the unique
    constraint catches mirror duplicates; directional pairs keep their order
    (source→target IS the forward direction)."""
    if rtype.is_symmetric and target_id < source_id:
        return target_id, source_id
    return source_id, target_id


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
    public_only: bool = False,
) -> tuple[list[Relationship], int]:
    query = (
        select(Relationship)
        .join(
            RelationshipType,
            Relationship.relationship_type_id == RelationshipType.id,
        )
        .where(Relationship.world_id == world_id)
    )
    if public_only:
        # Both endpoints must be visible — same both-endpoints-visible rule
        # as timeline.py::dated_relationships and graph.py's induced-edges
        # check, applied here at the query level rather than left to the
        # caller. A COUNT (or a page) that includes ties to a hidden entity
        # would leak that hidden content exists even as a bare number: an
        # inflated total drives a "there's more" truncation hint pointing
        # at nothing, the same class of leak graph.py's has_more
        # suppression exists to prevent (see app/services/graph.py).
        source_entity = aliased(Entity)
        target_entity = aliased(Entity)
        query = query.join(source_entity, Relationship.source_entity_id == source_entity.id).join(
            target_entity, Relationship.target_entity_id == target_entity.id
        )
        query = query.where(
            source_entity.hidden_from_public.is_(False),
            target_entity.hidden_from_public.is_(False),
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
        # Relationship.id is the stable tiebreaker: a batch commits once for
        # many rows and Postgres's now() is transaction-start time, so tied
        # (sort_order, created_at) pairs are the norm, not the exception —
        # and tied rows have unspecified order across limit/offset pages.
        # Same fix, same reason, as app/services/entities.py.
        query.order_by(RelationshipType.sort_order, Relationship.created_at, Relationship.id)
        .limit(limit)
        .offset(offset)
    )
    return list(rows.all()), total
