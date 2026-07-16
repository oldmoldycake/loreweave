import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, EntityType, Relationship, RelationshipType
from app.services.dates import start_sort_key

# The timeline is a world-scale reading view, not a pager: fetch everything
# dated, sort through the shared seam, cap generously. v1.5 swaps
# start_sort_key for calendar-aware conversion — this module doesn't change.
MAX_ITEMS = 500


async def dated_entities(
    db: AsyncSession,
    world_id: uuid.UUID,
    type_keys: list[str],
    *,
    cap: int = MAX_ITEMS,
) -> tuple[list[Entity], bool]:
    query = select(Entity).where(
        Entity.world_id == world_id, Entity.start_year.is_not(None)
    )
    if type_keys:
        query = query.join(
            EntityType, Entity.entity_type_id == EntityType.id
        ).where(EntityType.key.in_(type_keys))
    rows = list((await db.scalars(query)).all())
    # Python-side sort, NOT SQL ORDER BY: ordering must flow through the one
    # swappable seam (dates.start_sort_key).
    rows.sort(key=lambda e: start_sort_key(e.start_year, e.start_month, e.start_day))
    return rows[:cap], len(rows) > cap


async def dated_relationships(
    db: AsyncSession,
    world_id: uuid.UUID,
    *,
    cap: int = MAX_ITEMS,
) -> tuple[list[tuple[Relationship, RelationshipType]], bool]:
    rows = (
        await db.execute(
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
    ).all()
    pairs = [(rel, rtype) for rel, rtype in rows]
    pairs.sort(
        key=lambda p: start_sort_key(p[0].start_year, p[0].start_month, p[0].start_day)
    )
    return pairs[:cap], len(pairs) > cap
