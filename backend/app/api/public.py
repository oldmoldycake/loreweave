import uuid
from collections import defaultdict
from contextlib import suppress
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response
from sqlalchemy import Row, func, select

from app.api.media import MAX_DISPOSITION_NAME, MEDIA_MAX_AGE, stream_media_object
from app.deps import DbSession
from app.models import (
    Calendar,
    Entity,
    EntityTag,
    EntityType,
    FieldDefinition,
    MapFeature,
    MapFeatureGroup,
    Media,
    RelationshipType,
    Tag,
    World,
    WorldMap,
)
from app.schemas.public import (
    PublicCalendarOut,
    PublicCustomFieldOut,
    PublicEntityCard,
    PublicEntityListPage,
    PublicEntityOut,
    PublicEraOut,
    PublicGraphOut,
    PublicGraphOverviewOut,
    PublicLeapRuleOut,
    PublicLinkOut,
    PublicMapFeatureOut,
    PublicMapGroupOut,
    PublicMapOut,
    PublicMediaOut,
    PublicMonthOut,
    PublicRelationshipOut,
    PublicSearchResult,
    PublicTimelineEntityItem,
    PublicTimelineEntityRef,
    PublicTimelineOut,
    PublicTimelineRelationshipItem,
    PublicTypeOut,
    PublicWorldOut,
)
from app.services import calendar_store, wikilinks
from app.services import entities as entities_svc
from app.services import public as public_svc
from app.services import relationships as relationships_svc
from app.services import timeline as timeline_svc
from app.services import world_maps as maps_svc
from app.services import worlds as worlds_svc
from app.services.dates import DATE_FIELDS
from app.services.graph import build_graph, build_overview
from app.services.search import search_entities
from app.services.tags import normalize_tag_filters

router = APIRouter(prefix="/public", tags=["public"])

# Entity detail embeds this entity's relationships rather than paging them
# separately, so the cap lives here instead of a Query() bound like the
# other public-surface limits (entities/graph overview above). Finding #24:
# this used to be an inline `limit=1000` with the returned total silently
# discarded, so a hub entity with more ties than the cap truncated with no
# signal to the reader — `public_get_entity` now surfaces it via
# `relationships_truncated` (same `truncated`-flag shape already used for
# PublicGraphOut/PublicGraphOverviewOut/PublicTimelineOut below).
PUBLIC_ENTITY_RELATIONSHIPS_LIMIT = 1000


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


async def _tag_map(db: DbSession, entity_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[str]]:
    """entity_id -> its tag names in order, for the entities named."""
    names: dict[uuid.UUID, list[str]] = defaultdict(list)
    if entity_ids:
        rows = await db.execute(
            select(EntityTag.entity_id, Tag.name)
            .join(Tag, Tag.id == EntityTag.tag_id)
            .where(EntityTag.entity_id.in_(entity_ids))
            .order_by(Tag.name)
        )
        for entity_id, name in rows:
            names[entity_id].append(name)
    return names


def _entity_card(entity: Entity, portrait_media_id: uuid.UUID | None) -> PublicEntityCard:
    return PublicEntityCard(
        id=entity.id,
        slug=entity.slug,
        name=entity.name,
        summary=entity.summary,
        entity_type_id=entity.entity_type_id,
        tags=[t.name for t in entity.tags],
        portrait_media_id=portrait_media_id,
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
            .where(
                EntityType.world_id == world.id,
                # Same rationale as the tags filter below: a type that exists
                # solely for hidden content would leak its name/icon/color.
                EntityType.id.in_(
                    select(Entity.entity_type_id).where(
                        Entity.world_id == world.id,
                        Entity.hidden_from_public.is_(False),
                    )
                ),
            )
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
        mood=world.mood,
        entity_count=entity_count,
        types=[
            PublicTypeOut(id=t.id, key=t.key, name=t.name, icon=t.icon, color=t.color)
            for t in types
        ],
        tags=list(tag_names),
        calendar=_public_calendar_out(cal) if cal is not None else None,
        cover_status=world.cover_status,
        cover_version=worlds_svc.cover_version(world),
    )


@router.get("/{world_slug}/cover")
async def get_public_world_cover(
    world: PublishedWorld, db: DbSession, request: Request
) -> Response:
    # A published world's cover is public; the whole route family is already
    # gated by _published_world (unpublished → 404, cover included).
    if world.cover_object_key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    ext = world.cover_object_key.rsplit(".", 1)[-1]
    return await stream_media_object(
        request,
        db,
        world.cover_object_key,
        worlds_svc.cover_content_type(world.cover_object_key),
        f"cover.{ext}",
    )


@router.get("/{world_slug}/cover/thumb")
async def get_public_world_cover_thumb(
    world: PublishedWorld, db: DbSession, request: Request
) -> Response:
    if world.cover_status != "ready" or world.cover_thumb_key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    thumb_type = "image/webp" if world.cover_thumb_key.endswith(".webp") else "image/jpeg"
    ext = "webp" if world.cover_thumb_key.endswith(".webp") else "jpg"
    return await stream_media_object(
        request, db, world.cover_thumb_key, thumb_type, f"cover-thumb.{ext}"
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
    # Same portrait OUTER JOIN as the private list route (Task 12) — no
    # separate _portrait_map query needed here.
    pairs, total = await entities_svc.list_entities(
        db,
        world.id,
        type_key=type_key,
        tag_names=tag_names,
        limit=limit,
        offset=offset,
        public_only=True,
    )
    return PublicEntityListPage(
        items=[_entity_card(e, portrait_id) for e, portrait_id in pairs],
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
    values = [
        (d, entity.custom_fields[str(d.id)])
        for d in definitions
        if str(d.id) in entity.custom_fields
    ]

    ref_ids: set[uuid.UUID] = set()
    texts = [entity.body]
    for d, raw in values:
        if d.field_type == "reference":
            # Malformed stored value: treated as broken, row dropped below.
            with suppress(ValueError):
                ref_ids.add(uuid.UUID(str(raw)))
        elif d.field_type == "markdown":
            texts.append(raw)
    limited = list(wikilinks.limit_texts(texts))
    targets = {name: None for text, _ in limited for name in wikilinks.parse_wikilinks(text)}
    linked = await wikilinks.resolve_names(db, world.id, targets)
    # What references and links lead to, as far as visitors may know of it.
    visible: dict[uuid.UUID, Row] = {}
    if wanted_ids := ref_ids.union(linked.values()):
        rows = await db.execute(
            select(Entity.id, Entity.name, Entity.slug).where(
                Entity.id.in_(wanted_ids),
                Entity.world_id == world.id,
                Entity.hidden_from_public.is_(False),
            )
        )
        visible = {row.id: row for row in rows}
    link_slugs = {
        name: visible[linked[name]].slug for name in targets if linked.get(name) in visible
    }

    # In the order of `texts`: first the body, then the markdown fields.
    shown = [
        wikilinks.text_for_visitors(text, link_slugs, cut=cut) + ("\n\n…" if cut else "")
        for text, cut in limited
    ]
    # One of those looked up can be missing, where a text was cut.
    shown_links = {name for text in shown for name in wikilinks.parse_wikilinks(text)}
    body = shown[0]
    markdown_values = iter(shown[1:])
    custom_fields: list[PublicCustomFieldOut] = []
    for d, raw in values:
        if d.field_type == "reference":
            try:
                target = visible.get(uuid.UUID(str(raw)))
            except ValueError:
                target = None
            if target is None:
                continue  # hidden or broken reference: invisible publicly
            value = target.name
        elif d.field_type == "markdown":
            value = next(markdown_values)
        else:
            value = raw
        custom_fields.append(
            PublicCustomFieldOut(label=d.label, field_type=d.field_type, value=value)
        )

    # Relationships from this entity's point of view. `public_only=True`
    # makes both the page AND `rel_total` visibility-aware (both endpoints
    # must be visible) — required so `relationships_truncated` below is
    # never driven by ties to hidden entities (see the comment in
    # relationships_svc.list_relationships for why a hidden-inclusive count
    # would itself be a leak). The per-item `other.hidden_from_public` check
    # in the loop below is now redundant with the query but kept as
    # defense in depth on this public-facing path.
    items, rel_total = await relationships_svc.list_relationships(
        db,
        world.id,
        entity_id=entity.id,
        type_key=None,
        tag_names=[],
        limit=PUBLIC_ENTITY_RELATIONSHIPS_LIMIT,
        offset=0,
        public_only=True,
    )
    relationships_truncated = rel_total > PUBLIC_ENTITY_RELATIONSHIPS_LIMIT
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

    backlink_rows = await wikilinks.list_backlinks(db, entity.id, public_only=True)
    backlink_ids = [e.id for e in backlink_rows]
    portraits = await _portrait_map(
        db, [other.id for _, other, _, _ in visible_rels] + backlink_ids
    )
    backlink_tags = await _tag_map(db, backlink_ids)

    relationships = [
        PublicRelationshipOut(
            label=label,
            direction=direction,
            other=_entity_card(other, portraits.get(other.id)),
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
    backlinks = [
        PublicEntityCard(
            id=e.id,
            slug=e.slug,
            name=e.name,
            summary=e.summary,
            entity_type_id=e.entity_type_id,
            tags=backlink_tags[e.id],
            portrait_media_id=portraits.get(e.id),
        )
        for e in backlink_rows
    ]

    # Members don't get a link to the page they're already on either.
    links = [
        PublicLinkOut(name=name, slug=slug)
        for name, slug in link_slugs.items()
        if name in shown_links and slug != entity.slug
    ]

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
        body=body,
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
        relationships_truncated=relationships_truncated,
        backlinks=backlinks,
        links=links,
        media=media,
    )


@router.get("/{world_slug}/search")
async def public_search(
    world: PublishedWorld,
    db: DbSession,
    q: Annotated[str, Query(min_length=2, max_length=200)],
) -> list[PublicSearchResult]:
    rows = await search_entities(db, world.id, q, public_only=True)
    return [PublicSearchResult(**row) for row in rows]


@router.get("/{world_slug}/graph/overview")
async def public_graph_overview(
    world: PublishedWorld,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 40,
) -> PublicGraphOverviewOut:
    return PublicGraphOverviewOut(
        **await build_overview(db, world.id, limit=limit, public_only=True)
    )


@router.get("/{world_slug}/graph")
async def public_graph(
    world: PublishedWorld,
    db: DbSession,
    root: Annotated[uuid.UUID, Query()],
    depth: Annotated[int, Query(ge=1, le=3)] = 1,
    types: Annotated[list[str] | None, Query()] = None,
) -> PublicGraphOut:
    root_entity = await entities_svc.get_entity_in_world(db, world.id, root)
    if root_entity is None or root_entity.hidden_from_public:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    graph = await build_graph(
        db, world.id, root, depth=depth, type_keys=types or [], public_only=True
    )
    return PublicGraphOut(**graph)


@router.get("/{world_slug}/timeline")
async def public_timeline(
    world: PublishedWorld,
    db: DbSession,
    types: Annotated[list[str] | None, Query()] = None,
    relationships: Annotated[bool, Query()] = False,
) -> PublicTimelineOut:
    cal = await calendar_store.get_active_calendar_def(db, world.id)
    entities, pairs, truncated = await timeline_svc.load_timeline(
        db, world.id, types or [], cal, relationships=relationships, public_only=True
    )
    return PublicTimelineOut(
        entities=[PublicTimelineEntityItem.model_validate(e) for e in entities],
        relationships=[
            PublicTimelineRelationshipItem(
                id=rel.id,
                type_key=rtype.key,
                label=rtype.forward_label,
                source=PublicTimelineEntityRef.model_validate(rel.source),
                target=PublicTimelineEntityRef.model_validate(rel.target),
                note=rel.note,
                start_era_id=rel.start_era_id,
                start_year=rel.start_year,
                start_month=rel.start_month,
                start_day=rel.start_day,
                end_era_id=rel.end_era_id,
                end_year=rel.end_year,
                end_month=rel.end_month,
                end_day=rel.end_day,
            )
            for rel, rtype in pairs
        ],
        truncated=truncated,
    )


def _public_filename(stem: str, object_key: str) -> str:
    """What a visitor's browser suggests when they save the image. The name of
    the uploaded file is for members only. `object_key` is the file that's sent,
    as a thumbnail can be of another type than its original."""
    extension = "." + object_key.rsplit(".", 1)[-1]
    return stem[: MAX_DISPOSITION_NAME - len(extension)] + extension


async def _visible_media(
    db: DbSession, world: World, media_id: uuid.UUID
) -> tuple[Media, Entity] | None:
    """Resolve a media row, with its entity, only if that entity is visible in
    this (already-published) world: media → its entity → world_id match and not
    hidden_from_public. Mirrors the world-existence-is-private pattern —
    unknown id, foreign-world id, and hidden-entity id all 404 identically."""
    media = await db.get(Media, media_id)
    if media is None:
        return None
    entity = await db.get(Entity, media.entity_id)
    if entity is None or entity.world_id != world.id or entity.hidden_from_public:
        return None
    return media, entity


@router.get("/{world_slug}/media/{media_id}/file")
async def public_media_file(
    media_id: uuid.UUID, world: PublishedWorld, db: DbSession, request: Request
) -> Response:
    visible = await _visible_media(db, world, media_id)
    if visible is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Media not found")
    media, entity = visible
    filename = _public_filename(entity.slug, media.object_key)
    return await stream_media_object(
        request, db, media.object_key, media.content_type, filename, max_age=MEDIA_MAX_AGE
    )


@router.get("/{world_slug}/media/{media_id}/thumb")
async def public_media_thumb(
    media_id: uuid.UUID, world: PublishedWorld, db: DbSession, request: Request
) -> Response:
    visible = await _visible_media(db, world, media_id)
    if visible is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Thumbnail not ready")
    media, entity = visible
    if media.thumb_status != "ready" or media.thumb_key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Thumbnail not ready")
    thumb_type = "image/webp" if media.thumb_key.endswith(".webp") else "image/jpeg"
    filename = _public_filename(entity.slug, media.thumb_key)
    return await stream_media_object(
        request, db, media.thumb_key, thumb_type, filename, max_age=MEDIA_MAX_AGE
    )


async def _visible_map(db: DbSession, world: World, map_id: uuid.UUID) -> WorldMap:
    world_map = await db.scalar(
        select(WorldMap).where(WorldMap.id == map_id, WorldMap.world_id == world.id)
    )
    if world_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return world_map


def _visible_feature_conditions():
    """Shared visibility filter for ALL public feature queries. A feature ships
    only when THREE things hold: it isn't flagged hidden, its linked entity
    isn't hidden, and its group isn't hidden. One source of truth so a future
    rule change can't be applied to two queries and missed in a third.

    Callers must already outerjoin BOTH Entity (on MapFeature.entity_id) and
    MapFeatureGroup (on MapFeature.group_id)."""
    return (
        MapFeature.hidden_from_public.is_(False),
        (MapFeature.entity_id.is_(None)) | (Entity.hidden_from_public.is_(False)),
        (MapFeature.group_id.is_(None)) | (MapFeatureGroup.hidden_from_public.is_(False)),
    )


def _public_map_out(world_map: WorldMap, feature_count: int) -> PublicMapOut:
    return PublicMapOut(
        id=world_map.id,
        name=world_map.name,
        sort_order=world_map.sort_order,
        image_status=world_map.image_status,
        image_version=maps_svc.map_image_version(world_map),
        width=world_map.width,
        height=world_map.height,
        feature_count=feature_count,
    )


@router.get("/{world_slug}/maps")
async def list_public_maps(world: PublishedWorld, db: DbSession) -> list[PublicMapOut]:
    rows = (
        await db.scalars(
            select(WorldMap)
            .where(WorldMap.world_id == world.id)
            .order_by(WorldMap.sort_order, WorldMap.created_at)
        )
    ).all()
    # Public feature_count counts VISIBLE features only — a hidden-feature
    # tally would leak that secrets exist.
    counts_rows = await db.execute(
        select(MapFeature.map_id, func.count())
        .join(WorldMap, WorldMap.id == MapFeature.map_id)
        .outerjoin(Entity, Entity.id == MapFeature.entity_id)
        .outerjoin(MapFeatureGroup, MapFeatureGroup.id == MapFeature.group_id)
        .where(WorldMap.world_id == world.id, *_visible_feature_conditions())
        .group_by(MapFeature.map_id)
    )
    counts = dict(counts_rows.all())
    return [_public_map_out(m, counts.get(m.id, 0)) for m in rows]


@router.get("/{world_slug}/maps/{map_id}")
async def get_public_map(world: PublishedWorld, map_id: uuid.UUID, db: DbSession) -> PublicMapOut:
    world_map = await _visible_map(db, world, map_id)
    rows = await db.execute(
        select(func.count())
        .select_from(MapFeature)
        .outerjoin(Entity, Entity.id == MapFeature.entity_id)
        .outerjoin(MapFeatureGroup, MapFeatureGroup.id == MapFeature.group_id)
        .where(MapFeature.map_id == map_id, *_visible_feature_conditions())
    )
    return _public_map_out(world_map, rows.scalar_one())


@router.get("/{world_slug}/maps/{map_id}/features")
async def list_public_map_features(
    world: PublishedWorld, map_id: uuid.UUID, db: DbSession
) -> list[PublicMapFeatureOut]:
    await _visible_map(db, world, map_id)
    rows = (
        await db.execute(
            select(MapFeature, Entity)
            .outerjoin(Entity, Entity.id == MapFeature.entity_id)
            .outerjoin(MapFeatureGroup, MapFeatureGroup.id == MapFeature.group_id)
            .where(MapFeature.map_id == map_id, *_visible_feature_conditions())
            .order_by(
                maps_svc.feature_kind_rank(),
                func.coalesce(MapFeatureGroup.sort_order, 0),
                MapFeature.sort_order,
                MapFeature.created_at,
            )
        )
    ).all()
    portraits = await _portrait_map(db, [e.id for _, e in rows if e is not None])
    return [
        PublicMapFeatureOut(
            id=feature.id,
            kind=feature.kind,
            label=feature.label,
            geometry=feature.geometry,
            style=feature.style,
            group_id=feature.group_id,
            entity=_entity_card(entity, portraits.get(entity.id)) if entity else None,
            target_map_id=feature.target_map_id,
            **{f: getattr(feature, f) for f in DATE_FIELDS},
        )
        for feature, entity in rows
    ]


@router.get("/{world_slug}/map-groups")
async def list_public_map_groups(world: PublishedWorld, db: DbSession) -> list[PublicMapGroupOut]:
    """The world's map legend. World-scoped like the private route (groups are
    defined once per world), and a group appears ONLY if it currently paints at
    least one publicly visible feature.

    Flagging the group hidden is not the only way its name is a secret: a group
    whose every feature is individually hidden, or which has been created but
    not yet drawn with, would otherwise leak its name to anyone who fetches this
    endpoint directly. Same reasoning as the feature_count rule above — a tally
    (or a legend entry) that only secrets could have produced still leaks."""
    visible_group_ids = (
        select(MapFeature.group_id)
        .join(WorldMap, WorldMap.id == MapFeature.map_id)
        .outerjoin(Entity, Entity.id == MapFeature.entity_id)
        .outerjoin(MapFeatureGroup, MapFeatureGroup.id == MapFeature.group_id)
        .where(
            WorldMap.world_id == world.id,
            MapFeature.group_id.is_not(None),
            *_visible_feature_conditions(),
        )
        .scalar_subquery()
    )
    rows = await db.scalars(
        select(MapFeatureGroup)
        .where(
            MapFeatureGroup.world_id == world.id,
            MapFeatureGroup.hidden_from_public.is_(False),
            MapFeatureGroup.id.in_(visible_group_ids),
        )
        .order_by(MapFeatureGroup.sort_order, MapFeatureGroup.created_at)
    )
    return [
        PublicMapGroupOut(id=g.id, name=g.name, color=g.color, fill=g.fill, sort_order=g.sort_order)
        for g in rows.all()
    ]


@router.get("/{world_slug}/maps/{map_id}/render")
async def get_public_map_render(
    world: PublishedWorld, map_id: uuid.UUID, db: DbSession, request: Request
) -> Response:
    world_map = await _visible_map(db, world, map_id)
    if world_map.image_status != "ready":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    key = world_map.render_key or world_map.object_key
    content_type = "image/webp" if key.endswith(".webp") else world_map.content_type
    return await stream_media_object(request, db, key, content_type, _public_filename("map", key))


@router.get("/{world_slug}/maps/{map_id}/thumb")
async def get_public_map_thumb(
    world: PublishedWorld, map_id: uuid.UUID, db: DbSession, request: Request
) -> Response:
    world_map = await _visible_map(db, world, map_id)
    if world_map.image_status != "ready" or world_map.thumb_key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    thumb_type = "image/webp" if world_map.thumb_key.endswith(".webp") else "image/jpeg"
    filename = _public_filename("map", world_map.thumb_key)
    return await stream_media_object(request, db, world_map.thumb_key, thumb_type, filename)
