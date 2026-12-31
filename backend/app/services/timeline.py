import uuid
from bisect import bisect_right

from sqlalchemy import Row, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Bundle, aliased

from app.models import Entity, EntityType, Relationship, RelationshipType
from app.services.calendars import CalendarDef
from app.services.dates import DATE_FIELDS, start_sort_key

# The timeline is a world-scale reading view, not a pager: sort everything
# dated through the shared seam, cap generously. v1.5 swaps start_sort_key for
# calendar-aware conversion — this module doesn't change.
#
# Sorting needs every dated row, so that query reads only what the order
# depends on. The rest is read for the rows that are shown, and only the
# columns the timeline has.
MAX_ITEMS = 500


def _start_columns(model) -> tuple:
    return model.start_era_id, model.start_year, model.start_month, model.start_day


def _date_columns(model) -> list:
    return [getattr(model, field) for field in DATE_FIELDS]


def _start_key(cal: CalendarDef, item: Row) -> tuple[int, int, int, int]:
    return start_sort_key(cal, item.start_era_id, item.start_year, item.start_month, item.start_day)


async def load_timeline(
    db: AsyncSession,
    world_id: uuid.UUID,
    type_keys: list[str],
    cal: CalendarDef,
    *,
    relationships: bool,
    cap: int = MAX_ITEMS,
    public_only: bool = False,
) -> tuple[list[Row], list[Row], bool]:
    """(entities, (relationship, type) pairs, whether anything was left out).

    Each list has its own cap, and the page merges them. So when one is cut,
    the other stops at the same place: past it, the page would show later
    items as if nothing were missing before them. On one date the page puts
    entities before relationships, and so does the comparison here. Items
    whose year has no era sort after everything dated (start_sort_key), so
    they are the first to go."""
    entities, entities_cut = await dated_entities(
        db, world_id, type_keys, cal, cap=cap, public_only=public_only
    )
    if not relationships:
        return entities, [], entities_cut
    pairs, pairs_cut = await dated_relationships(
        db, world_id, cal, cap=cap, public_only=public_only
    )

    def entity_place(entity: Row) -> tuple:
        return _start_key(cal, entity), 0

    def pair_place(pair: Row) -> tuple:
        return _start_key(cal, pair.relationship), 1

    ends = []
    if entities_cut and entities:
        ends.append(entity_place(entities[-1]))
    if pairs_cut and pairs:
        ends.append(pair_place(pairs[-1]))
    if ends:
        end = min(ends)
        entities = entities[: bisect_right(entities, end, key=entity_place)]
        pairs = pairs[: bisect_right(pairs, end, key=pair_place)]
    return entities, pairs, entities_cut or pairs_cut


async def dated_entities(
    db: AsyncSession,
    world_id: uuid.UUID,
    type_keys: list[str],
    cal: CalendarDef,
    *,
    cap: int = MAX_ITEMS,
    public_only: bool = False,
) -> tuple[list[Row], bool]:
    query = select(Entity.id, Entity.name, *_start_columns(Entity)).where(
        Entity.world_id == world_id, Entity.start_year.is_not(None)
    )
    if public_only:
        query = query.where(Entity.hidden_from_public.is_(False))
    if type_keys:
        query = query.join(EntityType, Entity.entity_type_id == EntityType.id).where(
            EntityType.key.in_(type_keys)
        )
    # Python-side sort, NOT SQL ORDER BY: ordering must flow through the one
    # swappable seam (dates.start_sort_key). The SELECT has no ORDER BY, so
    # Postgres row order for ties is plan-dependent — append deterministic
    # tie-breaks (name, then id) so same-dated items order consistently
    # across calls, and so ties at the cap boundary don't change which rows
    # are returned.
    rows = sorted(
        (await db.execute(query)).all(), key=lambda e: (_start_key(cal, e), e.name, str(e.id))
    )
    shown = [e.id for e in rows[:cap]]
    details = await db.execute(
        select(
            Entity.id,
            Entity.name,
            Entity.slug,
            Entity.entity_type_id,
            Entity.summary,
            *_date_columns(Entity),
        ).where(Entity.id.in_(shown))
    )
    by_id = {e.id: e for e in details}
    # A row deleted between the two queries is skipped.
    return [by_id[id_] for id_ in shown if id_ in by_id], len(rows) > cap


async def dated_relationships(
    db: AsyncSession,
    world_id: uuid.UUID,
    cal: CalendarDef,
    *,
    cap: int = MAX_ITEMS,
    public_only: bool = False,
) -> tuple[list[Row], bool]:
    """(relationship, type) pairs; the relationship has its `source` and
    `target` entity."""
    source, target = aliased(Entity), aliased(Entity)
    query = select(Relationship.id, *_start_columns(Relationship)).where(
        Relationship.world_id == world_id,
        Relationship.start_year.is_not(None),
    )
    if public_only:
        # A relationship is public only when BOTH endpoints are — mirrors
        # graph.py's "edge touching a hidden entity is dropped" rule.
        query = (
            query.join(source, Relationship.source_entity_id == source.id)
            .join(target, Relationship.target_entity_id == target.id)
            .where(source.hidden_from_public.is_(False), target.hidden_from_public.is_(False))
        )
    # Same rationale as dated_entities: no SQL ORDER BY, so ties need an
    # explicit deterministic tie-break. Relationships have no natural label
    # cheap to sort by without an extra join, so fall back to id.
    rows = sorted((await db.execute(query)).all(), key=lambda r: (_start_key(cal, r), str(r.id)))
    shown = [r.id for r in rows[:cap]]
    details = await db.execute(
        select(
            Bundle(
                "relationship",
                Relationship.id,
                Relationship.source_entity_id,
                Relationship.target_entity_id,
                Relationship.note,
                *_date_columns(Relationship),
                *(
                    Bundle(side, end.id, end.name, end.slug, end.entity_type_id)
                    for side, end in (("source", source), ("target", target))
                ),
            ),
            Bundle("type", RelationshipType.key, RelationshipType.forward_label),
        )
        .join(RelationshipType, Relationship.relationship_type_id == RelationshipType.id)
        .join(source, Relationship.source_entity_id == source.id)
        .join(target, Relationship.target_entity_id == target.id)
        .where(Relationship.id.in_(shown))
    )
    by_id = {pair.relationship.id: pair for pair in details}
    return [by_id[id_] for id_ in shown if id_ in by_id], len(rows) > cap
