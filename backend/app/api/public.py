import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select

from app.deps import DbSession
from app.models import (
    Calendar,
    Entity,
    EntityTag,
    EntityType,
    FieldDefinition,
    Media,
    RelationshipType,
    Tag,
    World,
)
from app.schemas.public import (
    PublicCalendarOut,
    PublicCustomFieldOut,
    PublicEntityCard,
    PublicEntityListPage,
    PublicEntityOut,
    PublicEraOut,
    PublicLeapRuleOut,
    PublicLinkOut,
    PublicMediaOut,
    PublicMonthOut,
    PublicRelationshipOut,
    PublicTypeOut,
    PublicWorldOut,
)
from app.schemas.search import SearchResult
from app.services import entities as entities_svc
from app.services import public as public_svc
from app.services import relationships as relationships_svc
from app.services import wikilinks
from app.services.search import search_entities
from app.services.tags import normalize_tag_filters

router = APIRouter(prefix="/public", tags=["public"])


async def _published_world(world_slug: str, db: DbSession) -> World:
    world = await public_svc.get_published_world(db, world_slug)
    if world is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return world


PublishedWorld = Annotated[World, Depends(_published_world)]


async def _portrait_map(db: DbSession, entity_ids: list[uuid.UUID]) -> dict[uuid.UUID, uuid.UUID]:
    """entity_id -> its portrait media id, for the entities named."""
    if not entity_ids:
        return {}
    rows = await db.execute(
        select(Media.entity_id, Media.id).where(
            Media.entity_id.in_(entity_ids), Media.media_role == "portrait"
        )
    )
    return dict(rows.all())


def _entity_card(entity: Entity, portraits: dict[uuid.UUID, uuid.UUID]) -> PublicEntityCard:
    return PublicEntityCard(
        id=entity.id,
        slug=entity.slug,
        name=entity.name,
        summary=entity.summary,
        entity_type_id=entity.entity_type_id,
        tags=[t.name for t in entity.tags],
        portrait_media_id=portraits.get(entity.id),
    )


def _leap_rule_sort_key(rule, pos_by_month_id: dict) -> tuple:
    # Same canonicalization as app/api/calendars.py::calendar_out — leap
    # rules have no position column, so a fresh load's relationship order
    # (by random id) isn't stable without an explicit semantic sort.
    return (pos_by_month_id[rule.month_id], rule.every_n_years, rule.day_delta, str(rule.id))


def _public_calendar_out(cal: Calendar) -> PublicCalendarOut:
    pos_by_month_id = {m.id: m.position for m in cal.months}
    leap_rules = sorted(cal.leap_rules, key=lambda r: _leap_rule_sort_key(r, pos_by_month_id))
    eras = sorted(cal.eras, key=lambda e: e.position)
    months = sorted(cal.months, key=lambda m: m.position)
    weekdays = sorted(cal.weekdays, key=lambda w: w.position)
    return PublicCalendarOut(
        name=cal.name,
        description=cal.description,
        anchor_day_offset=cal.anchor_day_offset,
        epoch_weekday=cal.epoch_weekday,
        eras=[
            PublicEraOut(
                id=e.id,
                position=e.position,
                name=e.name,
                abbreviation=e.abbreviation,
                year_count=e.year_count,
                counts_backward=e.counts_backward,
            )
            for e in eras
        ],
        months=[
            PublicMonthOut(
                id=m.id,
                position=m.position,
                name=m.name,
                day_count=m.day_count,
                is_intercalary=m.is_intercalary,
            )
            for m in months
        ],
        weekdays=[w.name for w in weekdays],
        leap_rules=[
            PublicLeapRuleOut(
                every_n_years=r.every_n_years,
                month_index=pos_by_month_id[r.month_id],
                day_delta=r.day_delta,
            )
            for r in leap_rules
        ],
    )


@router.get("/{world_slug}")
async def public_get_world(world: PublishedWorld, db: DbSession) -> PublicWorldOut:
    entity_count = (
        await db.scalar(
            select(func.count())
            .select_from(Entity)
            .where(Entity.world_id == world.id, Entity.hidden_from_public.is_(False))
        )
        or 0
    )
    types = (
        await db.scalars(
            select(EntityType)
            .where(EntityType.world_id == world.id)
            .order_by(EntityType.sort_order, EntityType.name)
        )
    ).all()
    # Only tags actually carried by a visible entity — a tag name that
    # exists solely on a hidden entity would otherwise leak a hint of it.
    tag_names = (
        await db.scalars(
            select(Tag.name)
            .join(EntityTag, EntityTag.tag_id == Tag.id)
            .join(Entity, Entity.id == EntityTag.entity_id)
            .where(Tag.world_id == world.id, Entity.hidden_from_public.is_(False))
            .distinct()
            .order_by(Tag.name)
        )
    ).all()
    cal = await db.scalar(
        select(Calendar).where(Calendar.world_id == world.id, Calendar.is_active.is_(True))
    )
    return PublicWorldOut(
        name=world.name,
        slug=world.slug,
        description=world.description,
        entity_count=entity_count,
        types=[
            PublicTypeOut(id=t.id, key=t.key, name=t.name, icon=t.icon, color=t.color)
            for t in types
        ],
        tags=list(tag_names),
        calendar=_public_calendar_out(cal) if cal is not None else None,
    )


@router.get("/{world_slug}/entities")
async def public_list_entities(
    world: PublishedWorld,
    db: DbSession,
    type_key: Annotated[str | None, Query(alias="type")] = None,
    tag: Annotated[list[str] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PublicEntityListPage:
    try:
        tag_names = normalize_tag_filters(tag or [])
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    items, total = await entities_svc.list_entities(
        db,
        world.id,
        type_key=type_key,
        tag_names=tag_names,
        limit=limit,
        offset=offset,
        public_only=True,
    )
    portraits = await _portrait_map(db, [e.id for e in items])
    return PublicEntityListPage(
        items=[_entity_card(e, portraits) for e in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{world_slug}/entities/{entity_slug}")
async def public_get_entity(
    entity_slug: str, world: PublishedWorld, db: DbSession
) -> PublicEntityOut:
    entity = await entities_svc.get_entity_by_slug(db, world.id, entity_slug, public_only=True)
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")

    definitions = (
        await db.scalars(
            select(FieldDefinition)
            .where(
                FieldDefinition.world_id == world.id,
                FieldDefinition.entity_type_id == entity.entity_type_id,
            )
            .order_by(FieldDefinition.sort_order, FieldDefinition.label)
        )
    ).all()
    custom_fields = [
        PublicCustomFieldOut(label=d.label, value=entity.custom_fields[str(d.id)])
        for d in definitions
        if str(d.id) in entity.custom_fields
    ]

    # Relationships from this entity's point of view. The relationships
    # service has no public/hidden filter (Task 3 didn't add one), so the
    # visibility check happens here on the already-loaded source/target
    # entities instead of teaching that private service about publishing.
    items, _ = await relationships_svc.list_relationships(
        db, world.id, entity_id=entity.id, type_key=None, tag_names=[], limit=1000, offset=0
    )
    rtype_ids = {r.relationship_type_id for r in items}
    rtypes: dict[uuid.UUID, RelationshipType] = {}
    if rtype_ids:
        rows = await db.scalars(select(RelationshipType).where(RelationshipType.id.in_(rtype_ids)))
        rtypes = {rt.id: rt for rt in rows.all()}

    visible_rels = []
    for rel in items:
        forward = rel.source_entity_id == entity.id
        other = rel.target if forward else rel.source
        if other.hidden_from_public:
            continue
        rtype = rtypes[rel.relationship_type_id]
        label = rtype.forward_label if (forward or rtype.is_symmetric) else rtype.inverse_label
        direction = "forward" if forward else "inverse"
        visible_rels.append((rel, other, direction, label))

    backlink_entities = [
        e for e in await wikilinks.list_backlinks(db, entity.id) if not e.hidden_from_public
    ]
    portrait_ids = [other.id for _, other, _, _ in visible_rels] + [e.id for e in backlink_entities]
    portraits = await _portrait_map(db, portrait_ids)

    relationships = [
        PublicRelationshipOut(
            label=label,
            direction=direction,
            other=_entity_card(other, portraits),
            start_era_id=rel.start_era_id,
            start_year=rel.start_year,
            start_month=rel.start_month,
            start_day=rel.start_day,
            end_era_id=rel.end_era_id,
            end_year=rel.end_year,
            end_month=rel.end_month,
            end_day=rel.end_day,
            note=rel.note,
            weight=rel.weight,
        )
        for rel, other, direction, label in visible_rels
    ]
    backlinks = [_entity_card(e, portraits) for e in backlink_entities]

    resolved, unresolved = await wikilinks.list_links(db, entity.id)
    links = [
        PublicLinkOut(name=target.name, slug=None if target.hidden_from_public else target.slug)
        for target in resolved
    ] + [PublicLinkOut(name=name, slug=None) for name in unresolved]

    media_rows = (
        await db.scalars(
            select(Media)
            .where(Media.entity_id == entity.id)
            .order_by(Media.sort_order, Media.created_at)
        )
    ).all()
    media = [
        PublicMediaOut(id=m.id, media_role=m.media_role, thumb_status=m.thumb_status)
        for m in media_rows
    ]

    return PublicEntityOut(
        id=entity.id,
        slug=entity.slug,
        name=entity.name,
        summary=entity.summary,
        body=entity.body,
        entity_type_id=entity.entity_type_id,
        tags=[t.name for t in entity.tags],
        start_era_id=entity.start_era_id,
        start_year=entity.start_year,
        start_month=entity.start_month,
        start_day=entity.start_day,
        end_era_id=entity.end_era_id,
        end_year=entity.end_year,
        end_month=entity.end_month,
        end_day=entity.end_day,
        custom_fields=custom_fields,
        relationships=relationships,
        backlinks=backlinks,
        links=links,
        media=media,
    )


@router.get("/{world_slug}/search")
async def public_search(
    world: PublishedWorld,
    db: DbSession,
    q: Annotated[str, Query(min_length=2, max_length=200)],
) -> list[SearchResult]:
    rows = await search_entities(db, world.id, q, public_only=True)
    return [SearchResult(**row) for row in rows]
