import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models import Entity, EntityType, Relationship, RelationshipType
from app.services.calendars import CalendarDef
from app.services.dates import start_sort_key

# The timeline is a world-scale reading view, not a pager: fetch everything
# dated, sort through the shared seam, cap generously. v1.5 swaps
# start_sort_key for calendar-aware conversion — this module doesn't change.
MAX_ITEMS = 500


async def dated_entities(
    db: AsyncSession,
    world_id: uuid.UUID,
    type_keys: list[str],
    cal: CalendarDef,
    *,
    cap: int = MAX_ITEMS,
    public_only: bool = False,
) -> tuple[list[Entity], bool]:
    query = select(Entity).where(Entity.world_id == world_id, Entity.start_year.is_not(None))
    if public_only:
        query = query.where(Entity.hidden_from_public.is_(False))
    if type_keys:
        query = query.join(EntityType, Entity.entity_type_id == EntityType.id).where(
            EntityType.key.in_(type_keys)
        )
    rows = list((await db.scalars(query)).all())
    # Python-side sort, NOT SQL ORDER BY: ordering must flow through the one
    # swappable seam (dates.start_sort_key). The SELECT has no ORDER BY, so
    # Postgres row order for ties is plan-dependent — append deterministic
    # tie-breaks (name, then id) so same-dated items order consistently
    # across calls, and so ties at the cap boundary don't change which rows
    # are returned.
    rows.sort(
        key=lambda e: (
            start_sort_key(cal, e.start_era_id, e.start_year, e.start_month, e.start_day),
            e.name,
            str(e.id),
        )
    )
    return rows[:cap], len(rows) > cap


async def dated_relationships(
    db: AsyncSession,
    world_id: uuid.UUID,
    cal: CalendarDef,
    *,
    cap: int = MAX_ITEMS,
    public_only: bool = False,
) -> tuple[list[tuple[Relationship, RelationshipType]], bool]:
    query = (
        select(Relationship, RelationshipType)
        .join(
            RelationshipType,
            Relationship.relationship_type_id == RelationshipType.id,
        )
        .where(
            Relationship.world_id == world_id,
            Relationship.start_year.is_not(None),
        )
    )
    if public_only:
        # A relationship is public only when BOTH endpoints are — mirrors
        # graph.py's "edge touching a hidden entity is dropped" rule.
        source_entity = aliased(Entity)
        target_entity = aliased(Entity)
        query = query.join(source_entity, Relationship.source_entity_id == source_entity.id).join(
            target_entity, Relationship.target_entity_id == target_entity.id
        )
        query = query.where(
            source_entity.hidden_from_public.is_(False),
            target_entity.hidden_from_public.is_(False),
        )
    rows = (await db.execute(query)).all()
    pairs = [(rel, rtype) for rel, rtype in rows]
    # Same rationale as dated_entities: no SQL ORDER BY, so ties need an
    # explicit deterministic tie-break. Relationships have no natural label
    # cheap to sort by without an extra join, so fall back to id.
    pairs.sort(
        key=lambda p: (
            start_sort_key(
                cal, p[0].start_era_id, p[0].start_year, p[0].start_month, p[0].start_day
            ),
            str(p[0].id),
        )
    )
    return pairs[:cap], len(pairs) > cap
