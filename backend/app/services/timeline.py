import uuid
from bisect import bisect_right

from sqlalchemy import Label, Row, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Bundle, aliased

from app.models import Entity, EntityType, Relationship, RelationshipType
from app.services.calendars import CalendarDef
from app.services.dates import DATE_FIELDS, start_order

# The timeline is a world-scale reading view, not a pager: order everything
# dated through the shared seam, cap generously. The seam is dates.start_order,
# next to start_sort_key; nothing here knows how a calendar works.
#
# The database orders and cuts, and sends one row more than the cap, to tell
# whether there are more: a large world has tens of thousands of dated rows.
# It sends only the columns the timeline has.
MAX_ITEMS = 500

# The two ends of a relationship. Made once: an alias copies the whole model.
_source, _target = aliased(Entity), aliased(Entity)


def _date_columns(model) -> list:
    return [getattr(model, field) for field in DATE_FIELDS]


def _start_place(cal: CalendarDef, model) -> list[Label[int]]:
    """start_order, named, so that rows can carry it: load_timeline compares
    entities with relationships by it. The API doesn't answer with it."""
    return [part.label(f"start_{i}") for i, part in enumerate(start_order(cal, model))]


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
    whose year has no era in this calendar come after everything dated
    (start_order), so they are the first to go."""
    entities, entities_cut = await dated_entities(
        db, world_id, type_keys, cal, cap=cap, public_only=public_only
    )
    if not relationships:
        return entities, [], entities_cut
    pairs, pairs_cut = await dated_relationships(
        db, world_id, cal, cap=cap, public_only=public_only
    )

    def entity_place(entity: Row) -> tuple:
        return tuple(entity.place), 0

    def pair_place(pair: Row) -> tuple:
        return tuple(pair.relationship.place), 1

    ends = []
    if entities_cut:
        ends.append(entity_place(entities[-1]))
    if pairs_cut:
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
    place = _start_place(cal, Entity)
    query = select(
        Entity.id,
        Entity.name,
        Entity.slug,
        Entity.entity_type_id,
        Entity.summary,
        *_date_columns(Entity),
        Bundle("place", *place),
    ).where(Entity.world_id == world_id, Entity.start_year.is_not(None))
    if public_only:
        query = query.where(Entity.hidden_from_public.is_(False))
    if type_keys:
        query = query.join(EntityType, Entity.entity_type_id == EntityType.id).where(
            EntityType.key.in_(type_keys)
        )
    # The name, by code point rather than by the database's language, and then
    # the id put items of one date in the same order every time, and decide
    # which of them make the cut.
    query = query.order_by(*place, Entity.name.collate("C"), Entity.id).limit(cap + 1)
    rows = list((await db.execute(query)).all())
    return rows[:cap], len(rows) > cap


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
    place = _start_place(cal, Relationship)
    query = (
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
                    for side, end in (("source", _source), ("target", _target))
                ),
                Bundle("place", *place),
            ),
            Bundle("type", RelationshipType.key, RelationshipType.forward_label),
        )
        .join(RelationshipType, Relationship.relationship_type_id == RelationshipType.id)
        .join(_source, Relationship.source_entity_id == _source.id)
        .join(_target, Relationship.target_entity_id == _target.id)
        .where(Relationship.world_id == world_id, Relationship.start_year.is_not(None))
    )
    if public_only:
        # A relationship is public only when BOTH endpoints are — mirrors
        # graph.py's "edge touching a hidden entity is dropped" rule.
        query = query.where(
            _source.hidden_from_public.is_(False), _target.hidden_from_public.is_(False)
        )
    # Relationships have no natural label to break ties by, so only the id does.
    rows = list((await db.execute(query.order_by(*place, Relationship.id).limit(cap + 1))).all())
    return rows[:cap], len(rows) > cap
