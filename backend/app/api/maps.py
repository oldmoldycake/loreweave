"""World maps: CRUD + image upload/replace + streaming.

Upload pipeline mirrors app/api/media.py (sanitize -> put -> commit ->
enqueue), with two map-specific twists: intrinsic width/height are stamped
synchronously at upload (pin coordinates are normalized against them), and
every image upload writes keys under a fresh {rev} path segment because
stream_media_object's ETag treats key content as immutable."""

import uuid
from typing import Annotated

import anyio.to_thread
import structlog
from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import Response
from sqlalchemy import func, or_, select, update

from app.api.media import stream_media_object
from app.core.config import Settings, get_settings
from app.deps import (
    CurrentUser,
    DbSession,
    WorldContext,
    check_still_editor,
    require_world_access,
    upload_route,
)
from app.models import Entity, MapFeature, MapFeatureGroup, Media, User, WorldMap
from app.schemas.world_map import (
    EntityMapFeatureOut,
    FeatureEntityOut,
    MapFeatureCreate,
    MapFeatureGroupCreate,
    MapFeatureGroupOut,
    MapFeatureGroupUpdate,
    MapFeatureOut,
    MapFeatureUpdate,
    MapRef,
    WorldMapListItem,
    WorldMapOut,
    WorldMapUpdate,
)
from app.services import calendar_store, dates, storage
from app.services import media as media_svc
from app.services import world_maps as svc
from app.services.entities import get_entity_in_world
from app.services.jobs import Enqueuer
from app.services.worlds import lock_world

log = structlog.get_logger()

router = APIRouter(
    prefix="/worlds/{world_id}/maps", tags=["maps"], route_class=upload_route("map_max_bytes")
)

Viewer = Annotated[WorldContext, Depends(require_world_access())]
Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]
AppSettings = Annotated[Settings, Depends(get_settings)]

# Groups are WORLD-scoped, not map-scoped (spec decision 9): defined once with
# one colour and one default fill, then shown on whichever maps use them. Own
# router because the prefix differs from this module's /worlds/{id}/maps.
groups_router = APIRouter(prefix="/worlds/{world_id}/map-groups", tags=["maps"])


@groups_router.post("", status_code=status.HTTP_201_CREATED)
async def create_map_feature_group(
    payload: MapFeatureGroupCreate, ctx: Editor, db: DbSession
) -> MapFeatureGroupOut:
    data = payload.model_dump()
    # `model_fields_set`, not truthiness: sort_order 0 means "first in the
    # legend" and is a legal explicit request, not an absent field.
    if "sort_order" not in payload.model_fields_set:
        data["sort_order"] = await svc.next_group_sort_order(db, ctx.world.id)
    group = MapFeatureGroup(world_id=ctx.world.id, **data)
    db.add(group)
    await db.commit()
    await db.refresh(group)
    return MapFeatureGroupOut.model_validate(group)


@groups_router.get("")
async def list_map_feature_groups(ctx: Viewer, db: DbSession) -> list[MapFeatureGroupOut]:
    rows = await db.scalars(
        select(MapFeatureGroup)
        .where(MapFeatureGroup.world_id == ctx.world.id)
        .order_by(MapFeatureGroup.sort_order, MapFeatureGroup.created_at)
    )
    return [MapFeatureGroupOut.model_validate(g) for g in rows.all()]


async def _require_group(db, world_id: uuid.UUID, group_id: uuid.UUID) -> MapFeatureGroup:
    group = await svc.get_group_in_world(db, world_id, group_id)
    if group is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Group not found")
    return group


@groups_router.patch("/{group_id}")
async def update_map_feature_group(
    group_id: uuid.UUID, payload: MapFeatureGroupUpdate, ctx: Editor, db: DbSession
) -> MapFeatureGroupOut:
    group = await _require_group(db, ctx.world.id, group_id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(group, field, value)
    await db.commit()
    await db.refresh(group)
    return MapFeatureGroupOut.model_validate(group)


@groups_router.delete("/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_map_feature_group(group_id: uuid.UUID, ctx: Editor, db: DbSession) -> None:
    """Features survive with group_id NULL — the FK is ON DELETE SET NULL, so
    deleting a legend entry ungroups its features instead of destroying
    hand-drawn geometry.

    A HIDDEN group is the exception. Public visibility reads `group_id IS NULL`
    as visible, so dropping the group would republish exactly the features the
    group existed to hide. Carry the flag down first: fail closed, and let the
    editor re-publish deliberately."""
    await lock_world(db, ctx.world.id, in_turn=True)
    group = await _require_group(db, ctx.world.id, group_id)
    if group.hidden_from_public:
        await db.execute(
            update(MapFeature)
            .where(MapFeature.group_id == group.id)
            .values(hidden_from_public=True)
        )
    await db.delete(group)
    await db.commit()


def _map_out(world_map: WorldMap) -> WorldMapOut:
    return WorldMapOut(
        id=world_map.id,
        name=world_map.name,
        sort_order=world_map.sort_order,
        filename=world_map.filename,
        content_type=world_map.content_type,
        size_bytes=world_map.size_bytes,
        width=world_map.width,
        height=world_map.height,
        image_status=world_map.image_status,
        image_version=svc.map_image_version(world_map),
        created_at=world_map.created_at,
        updated_at=world_map.updated_at,
    )


async def _read_validated_image(
    file: UploadFile, settings: Settings
) -> tuple[bytes, str, int, int]:
    """Shared by create + replace: (clean bytes, content_type, width, height).
    Raises HTTPException 415/413/422."""
    content_type = (file.content_type or "").lower()
    if content_type not in svc.MAP_ALLOWED_TYPES:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "Only JPEG, PNG and WebP images are accepted for maps",
        )
    data = await file.read(settings.map_max_bytes + 1)
    if len(data) > settings.map_max_bytes:
        raise HTTPException(
            status.HTTP_413_CONTENT_TOO_LARGE,
            f"File exceeds the {settings.map_max_bytes}-byte limit",
        )
    if not data:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Empty file")
    try:
        clean = await media_svc.sanitize(data, content_type, max_px=settings.map_max_px)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    # The per-side dimension cap was already enforced while cleaning
    # above; this just stamps width/height for pin-coordinate normalization.
    width, height = await anyio.to_thread.run_sync(svc.image_dimensions, clean)
    return clean, content_type, width, height


async def _store(
    db, world_id: uuid.UUID, user: User, object_key: str, clean: bytes, content_type: str
) -> None:
    """Storage failure 502s (same contract as media upload). It may take long:
    this holds no database connection meanwhile, and then checks again whether
    the user may still edit the world. If not, the file goes again. Commits, so
    call it before changing anything."""
    await db.commit()
    try:
        await storage.put_object(object_key, clean, content_type)
    except Exception:
        log.exception("map_upload_storage_failed", key=object_key)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Object storage upload failed") from None
    try:
        await check_still_editor(world_id, user, db)
    except HTTPException:
        await db.rollback()
        await media_svc.delete_objects([object_key])
        raise


async def _commit_and_process(db, enqueue: Enqueuer, world_map: WorldMap) -> None:
    """commit -> enqueue(False -> image_status='failed').

    WorldMap carries TimestampMixin's onupdate=func.now() on updated_at:
    unlike an INSERT (whose server defaults come back via RETURNING in the
    same flush), an UPDATE leaves that column's fresh value known only to
    the DB, so callers that return a mutated row need a refresh
    (same pattern as entities.py/fields.py's commit+refresh)."""
    await db.commit()
    await db.refresh(world_map)
    enqueued = await enqueue("process_map_image", str(world_map.id))
    if not enqueued:
        log.warning("map_process_enqueue_failed", map_id=str(world_map.id))
        world_map.image_status = "failed"
        await db.commit()
        await db.refresh(world_map)


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_world_map(
    ctx: Editor,
    user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
    enqueue: Enqueuer,
    file: Annotated[UploadFile, File()],
    name: Annotated[str, Form(min_length=1, max_length=200)],
) -> WorldMapOut:
    # Cleaning may wait its turn for a while: hold no database connection
    # meanwhile, and check again what may have changed.
    await db.commit()
    clean, content_type, width, height = await _read_validated_image(file, settings)
    ctx = await check_still_editor(ctx.world.id, user, db)
    map_id = uuid.uuid4()  # pre-generated: object_key known before the row exists
    object_key = svc.original_key(
        ctx.world.id, map_id, uuid.uuid4().hex[:8], svc.MAP_ALLOWED_TYPES[content_type]
    )
    await _store(db, ctx.world.id, user, object_key, clean, content_type)
    world_map = WorldMap(
        id=map_id,
        world_id=ctx.world.id,
        uploader_id=user.id,
        name=name,
        sort_order=await svc.next_map_sort_order(db, ctx.world.id),
        filename=(file.filename or "map")[:255],
        content_type=content_type,
        size_bytes=len(clean),
        width=width,
        height=height,
        object_key=object_key,
    )
    db.add(world_map)
    await _commit_and_process(db, enqueue, world_map)
    return _map_out(world_map)


@router.get("")
async def list_world_maps(ctx: Viewer, db: DbSession) -> list[WorldMapListItem]:
    rows = await db.scalars(
        select(WorldMap)
        .where(WorldMap.world_id == ctx.world.id)
        .order_by(WorldMap.sort_order, WorldMap.created_at)
    )
    counts = await svc.feature_counts(db, ctx.world.id)
    return [
        WorldMapListItem(**_map_out(m).model_dump(), feature_count=counts.get(m.id, 0))
        for m in rows.all()
    ]


@router.get("/{map_id}")
async def get_world_map(map_id: uuid.UUID, ctx: Viewer, db: DbSession) -> WorldMapOut:
    world_map = await svc.get_map_in_world(db, ctx.world.id, map_id)
    if world_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map not found")
    return _map_out(world_map)


@router.patch("/{map_id}")
async def update_world_map(
    map_id: uuid.UUID, payload: WorldMapUpdate, ctx: Editor, db: DbSession
) -> WorldMapOut:
    world_map = await svc.get_map_in_world(db, ctx.world.id, map_id)
    if world_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map not found")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(world_map, field, value)
    await db.commit()
    await db.refresh(world_map)
    return _map_out(world_map)


@router.delete("/{map_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_world_map(map_id: uuid.UUID, ctx: Editor, db: DbSession) -> None:
    await lock_world(db, ctx.world.id, in_turn=True)
    # Locked until the commit: meanwhile nobody can link a new shape here, and
    # no worker or replacement can add objects that would be left behind.
    world_map = await db.scalar(
        select(WorldMap)
        .where(WorldMap.id == map_id, WorldMap.world_id == ctx.world.id)
        .with_for_update()
    )
    if world_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map not found")
    # A shape with an entity or a label of its own stays, without its link. One
    # with only the link goes with the map: the database wants one of the three.
    await db.execute(
        update(MapFeature)
        .where(
            MapFeature.target_map_id == map_id,
            or_(MapFeature.entity_id.is_not(None), MapFeature.label.regexp_match(r"\S")),
        )
        .values(target_map_id=None)
    )
    keys = [k for k in (world_map.object_key, world_map.render_key, world_map.thumb_key) if k]
    await db.delete(world_map)
    await db.commit()
    await media_svc.delete_objects(keys)


@router.post("/{map_id}/image")
async def replace_world_map_image(
    map_id: uuid.UUID,
    ctx: Editor,
    user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
    enqueue: Enqueuer,
    file: Annotated[UploadFile, File()],
) -> WorldMapOut:
    await _require_map(db, ctx.world.id, map_id)
    await db.commit()  # as in create_world_map
    clean, content_type, width, height = await _read_validated_image(file, settings)
    ctx = await check_still_editor(ctx.world.id, user, db)
    object_key = svc.original_key(
        ctx.world.id, map_id, uuid.uuid4().hex[:8], svc.MAP_ALLOWED_TYPES[content_type]
    )
    await _store(db, ctx.world.id, user, object_key, clean, content_type)
    # Read afresh, and locked until the commit: the worker or another
    # replacement may have changed the row, and with it which objects are old.
    # Only now, so that nobody has to wait for storage to edit the map.
    world_map = await db.get(WorldMap, map_id, populate_existing=True, with_for_update=True)
    if world_map is None:
        await db.rollback()
        await media_svc.delete_objects([object_key])
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map not found")
    old_keys = [k for k in (world_map.object_key, world_map.render_key, world_map.thumb_key) if k]
    world_map.object_key = object_key
    world_map.render_key = None
    world_map.thumb_key = None
    world_map.image_status = "pending"
    world_map.filename = (file.filename or "map")[:255]
    world_map.content_type = content_type
    world_map.size_bytes = len(clean)
    world_map.width = width
    world_map.height = height
    await _commit_and_process(db, enqueue, world_map)
    await db.commit()  # storage may take long: hold no database connection meanwhile
    await media_svc.delete_objects(old_keys)
    return _map_out(world_map)


@router.get("/{map_id}/render")
async def get_map_render(
    map_id: uuid.UUID, ctx: Viewer, db: DbSession, request: Request
) -> Response:
    world_map = await svc.get_map_in_world(db, ctx.world.id, map_id)
    if world_map is None or world_map.image_status != "ready":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map image not ready")
    # Small originals skip the rendition (render_key stays NULL) — serve the
    # original itself.
    key = world_map.render_key or world_map.object_key
    content_type = "image/webp" if key.endswith(".webp") else world_map.content_type
    return await stream_media_object(request, db, key, content_type, world_map.filename)


@router.get("/{map_id}/thumb")
async def get_map_thumb(
    map_id: uuid.UUID, ctx: Viewer, db: DbSession, request: Request
) -> Response:
    world_map = await svc.get_map_in_world(db, ctx.world.id, map_id)
    if world_map is None or world_map.image_status != "ready" or world_map.thumb_key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Thumbnail not ready")
    thumb_type = "image/webp" if world_map.thumb_key.endswith(".webp") else "image/jpeg"
    return await stream_media_object(
        request, db, world_map.thumb_key, thumb_type, f"thumb-{world_map.filename}"
    )


@router.get("/{map_id}/file")
async def get_map_file(map_id: uuid.UUID, ctx: Viewer, db: DbSession, request: Request) -> Response:
    world_map = await svc.get_map_in_world(db, ctx.world.id, map_id)
    if world_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map not found")
    return await stream_media_object(
        request, db, world_map.object_key, world_map.content_type, world_map.filename
    )


async def _require_map(db, world_id: uuid.UUID, map_id: uuid.UUID) -> WorldMap:
    world_map = await svc.get_map_in_world(db, world_id, map_id)
    if world_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map not found")
    return world_map


async def _validate_feature_targets(
    db,
    world_id: uuid.UUID,
    host_map_id: uuid.UUID,
    entity_id: uuid.UUID | None,
    target_map_id: uuid.UUID | None,
    group_id: uuid.UUID | None,
) -> None:
    """Every reference must live in THIS world. Cross-world ids are 422, not
    404: the request reached a map the caller can see, so the bad input is the
    payload, not the route."""
    if entity_id is not None and await get_entity_in_world(db, world_id, entity_id) is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Linked entity not found in this world"
        )
    if group_id is not None and await svc.get_group_in_world(db, world_id, group_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Group not found in this world")
    if target_map_id is not None:
        if target_map_id == host_map_id:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "A feature cannot link to its own map"
            )
        if await svc.get_map_in_world(db, world_id, target_map_id) is None:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "Target map not found in this world"
            )


async def _portrait_thumbs(
    db, entity_ids: list[uuid.UUID]
) -> dict[uuid.UUID, tuple[uuid.UUID, bool]]:
    """entity_id -> (portrait media id, thumb ready) — feature-preview enrichment."""
    if not entity_ids:
        return {}
    rows = await db.execute(
        select(Media.entity_id, Media.id, Media.thumb_status).where(
            Media.entity_id.in_(entity_ids), Media.media_role == "portrait"
        )
    )
    return {eid: (mid, ts == "ready") for eid, mid, ts in rows.all()}


def _feature_out(
    feature: MapFeature,
    entity: Entity | None,
    portraits: dict[uuid.UUID, tuple[uuid.UUID, bool]],
    target_names: dict[uuid.UUID, str],
) -> MapFeatureOut:
    entity_out = None
    if entity is not None:
        portrait_id, thumb_ready = portraits.get(entity.id, (None, False))
        entity_out = FeatureEntityOut(
            id=entity.id,
            name=entity.name,
            slug=entity.slug,
            entity_type_id=entity.entity_type_id,
            summary=entity.summary,
            portrait_media_id=portrait_id,
            portrait_thumb_ready=thumb_ready,
        )
    target = None
    if feature.target_map_id is not None and feature.target_map_id in target_names:
        target = MapRef(id=feature.target_map_id, name=target_names[feature.target_map_id])
    return MapFeatureOut(
        id=feature.id,
        map_id=feature.map_id,
        kind=feature.kind,
        group_id=feature.group_id,
        label=feature.label,
        geometry=feature.geometry,
        style=feature.style,
        sort_order=feature.sort_order,
        hidden_from_public=feature.hidden_from_public,
        entity=entity_out,
        target_map=target,
        **{f: getattr(feature, f) for f in dates.DATE_FIELDS},
    )


async def _features_out(db, map_id: uuid.UUID) -> list[MapFeatureOut]:
    """One joined query plus a portrait map — same enrichment shape v1.9's
    list_map_pins produced, extended to every kind.

    Rows come back in DERIVED z-order (never stored): kind base order
    (region -> path -> label -> pin, so pins stay clickable on top), then the
    group's sort_order, then the feature's, then creation time. Both the
    private and the public surface therefore paint in the same order without
    each re-deriving it."""
    rows = (
        await db.execute(
            select(MapFeature, Entity)
            .outerjoin(Entity, Entity.id == MapFeature.entity_id)
            .outerjoin(MapFeatureGroup, MapFeatureGroup.id == MapFeature.group_id)
            .where(MapFeature.map_id == map_id)
            .order_by(
                svc.feature_kind_rank(),
                func.coalesce(MapFeatureGroup.sort_order, 0),
                MapFeature.sort_order,
                MapFeature.created_at,
            )
        )
    ).all()
    portraits = await _portrait_thumbs(db, [e.id for _, e in rows if e is not None])
    target_ids = {f.target_map_id for f, _ in rows if f.target_map_id is not None}
    target_names: dict[uuid.UUID, str] = {}
    if target_ids:
        target_names = dict(
            (
                await db.execute(
                    select(WorldMap.id, WorldMap.name).where(WorldMap.id.in_(target_ids))
                )
            ).all()
        )
    return [_feature_out(feature, entity, portraits, target_names) for feature, entity in rows]


async def _feature_out_one(db, feature: MapFeature) -> MapFeatureOut:
    """One feature, enriched exactly as `_features_out` would enrich it.

    Create and update return a single row; rebuilding the whole map's list to
    pick one out of it meant re-reading every region's geometry JSONB on every
    pin drag. Ordering is the list's concern, not this one's."""
    entity = (
        await db.scalar(select(Entity).where(Entity.id == feature.entity_id))
        if feature.entity_id is not None
        else None
    )
    portraits = await _portrait_thumbs(db, [entity.id] if entity is not None else [])
    target_names: dict[uuid.UUID, str] = {}
    if feature.target_map_id is not None:
        name = await db.scalar(select(WorldMap.name).where(WorldMap.id == feature.target_map_id))
        if name is not None:
            target_names[feature.target_map_id] = name
    return _feature_out(feature, entity, portraits, target_names)


@router.post("/{map_id}/features", status_code=status.HTTP_201_CREATED)
async def create_map_feature(
    map_id: uuid.UUID, payload: MapFeatureCreate, ctx: Editor, user: CurrentUser, db: DbSession
) -> MapFeatureOut:
    date_values = payload.model_dump(include=set(dates.DATE_FIELDS), exclude_none=True)
    calendar = await calendar_store.lock_for_dates(db, ctx.world.id, user, date_values)
    await _require_map(db, ctx.world.id, map_id)
    # MapFeatureCreate already checked these at the boundary; re-checking here
    # is the service-layer half the JSONB geometry needs (no DB CHECK exists),
    # and it also covers any non-HTTP caller.
    svc.validate_geometry(payload.kind, payload.geometry)
    svc.validate_style(payload.kind, payload.style)
    await _validate_feature_targets(
        db, ctx.world.id, map_id, payload.entity_id, payload.target_map_id, payload.group_id
    )
    calendar_store.require_valid_dates(calendar, date_values)
    feature = MapFeature(map_id=map_id, **payload.model_dump())
    db.add(feature)
    await db.commit()
    return await _feature_out_one(db, feature)


@router.get("/{map_id}/features")
async def list_map_features(map_id: uuid.UUID, ctx: Viewer, db: DbSession) -> list[MapFeatureOut]:
    await _require_map(db, ctx.world.id, map_id)
    return await _features_out(db, map_id)


@router.patch("/{map_id}/features/{feature_id}")
async def update_map_feature(
    map_id: uuid.UUID,
    feature_id: uuid.UUID,
    payload: MapFeatureUpdate,
    ctx: Editor,
    user: CurrentUser,
    db: DbSession,
) -> MapFeatureOut:
    changes = payload.model_dump(exclude_unset=True)
    calendar = await calendar_store.lock_for_dates(db, ctx.world.id, user, changes)
    await _require_map(db, ctx.world.id, map_id)
    feature = await db.scalar(
        select(MapFeature).where(MapFeature.id == feature_id, MapFeature.map_id == map_id)
    )
    if feature is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Feature not found")
    # `kind` is immutable, so the STORED kind is what the new geometry must fit
    # — MapFeatureUpdate cannot make this check itself.
    if "geometry" in changes:
        svc.validate_geometry(feature.kind, changes["geometry"])
    if "style" in changes:
        svc.validate_style(feature.kind, changes["style"])
    merged = {
        "entity_id": changes.get("entity_id", feature.entity_id),
        "target_map_id": changes.get("target_map_id", feature.target_map_id),
        "label": changes.get("label", feature.label),
    }
    if all(v is None for v in merged.values()):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "a feature needs an entity, a target map, or a label",
        )
    if feature.kind == "label" and not merged["label"]:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "a label feature needs text in `label`"
        )
    await _validate_feature_targets(
        db,
        ctx.world.id,
        map_id,
        merged["entity_id"],
        merged["target_map_id"],
        changes.get("group_id", feature.group_id),
    )
    calendar_store.require_valid_dates(calendar, changes, feature)
    for field, value in changes.items():
        setattr(feature, field, value)
    await db.commit()
    return await _feature_out_one(db, feature)


@router.delete("/{map_id}/features/{feature_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_map_feature(
    map_id: uuid.UUID, feature_id: uuid.UUID, ctx: Editor, db: DbSession
) -> None:
    await _require_map(db, ctx.world.id, map_id)
    feature = await db.scalar(
        select(MapFeature).where(MapFeature.id == feature_id, MapFeature.map_id == map_id)
    )
    if feature is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Feature not found")
    await db.delete(feature)
    await db.commit()


# Reverse lookup lives on the entities path family; separate router object in
# this module, registered alongside `router` in app/api/__init__.py.
entity_features_router = APIRouter(prefix="/worlds/{world_id}", tags=["maps"])


@entity_features_router.get("/entities/{entity_id}/map-features")
async def list_entity_map_features(
    entity_id: uuid.UUID, ctx: Viewer, db: DbSession
) -> list[EntityMapFeatureOut]:
    """This entity's features across the world's maps. Feeds the entity page's
    'On maps' list and the new Territory list (its regions)."""
    if await get_entity_in_world(db, ctx.world.id, entity_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    rows = (
        await db.execute(
            select(MapFeature, WorldMap.name)
            .join(WorldMap, WorldMap.id == MapFeature.map_id)
            .where(MapFeature.entity_id == entity_id, WorldMap.world_id == ctx.world.id)
            .order_by(
                WorldMap.sort_order,
                WorldMap.created_at,
                svc.feature_kind_rank(),
                MapFeature.created_at,
            )
        )
    ).all()
    return [
        EntityMapFeatureOut(
            id=feature.id,
            kind=feature.kind,
            label=feature.label,
            map=MapRef(id=feature.map_id, name=map_name),
            **{f: getattr(feature, f) for f in dates.DATE_FIELDS},
        )
        for feature, map_name in rows
    ]
