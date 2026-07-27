"""World maps: CRUD + image upload/replace + streaming.

Upload pipeline mirrors app/api/media.py (sanitize -> put -> commit ->
enqueue), with two map-specific twists: intrinsic width/height are stamped
synchronously at upload (pin coordinates are normalized against them), and
every image upload writes keys under a fresh {rev} path segment because
stream_media_object's ETag treats key content as immutable."""

import functools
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
from sqlalchemy import select

from app.api.media import stream_media_object
from app.core.config import Settings, get_settings
from app.deps import CurrentUser, DbSession, WorldContext, require_world_access
from app.models import Entity, MapFeatureGroup, MapPin, Media, WorldMap
from app.schemas.world_map import (
    EntityMapPinOut,
    MapFeatureGroupCreate,
    MapFeatureGroupOut,
    MapFeatureGroupUpdate,
    MapPinCreate,
    MapPinOut,
    MapPinUpdate,
    PinEntityOut,
    PinMapRef,
    WorldMapListItem,
    WorldMapOut,
    WorldMapUpdate,
)
from app.services import media as media_svc
from app.services import storage
from app.services import world_maps as svc
from app.services.entities import get_entity_in_world
from app.services.jobs import Enqueuer

log = structlog.get_logger()

router = APIRouter(prefix="/worlds/{world_id}/maps", tags=["maps"])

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
    if not data["sort_order"]:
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
    hand-drawn geometry."""
    group = await _require_group(db, ctx.world.id, group_id)
    await db.delete(group)
    await db.commit()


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
        clean = await anyio.to_thread.run_sync(
            functools.partial(
                media_svc.sanitize_image, data, content_type, max_px=settings.map_max_px
            )
        )
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    # The per-side dimension cap was already enforced inside sanitize_image
    # above; this just stamps width/height for pin-coordinate normalization.
    width, height = await anyio.to_thread.run_sync(svc.image_dimensions, clean)
    return clean, content_type, width, height


async def _store_and_flag(
    db,
    enqueue: Enqueuer,
    world_map: WorldMap,
    object_key: str,
    clean: bytes,
    content_type: str,
) -> None:
    """put -> commit -> enqueue(False -> image_status='failed'). Storage
    failure rolls back and 502s (same contract as media upload).

    WorldMap carries TimestampMixin's onupdate=func.now() on updated_at:
    unlike an INSERT (whose server defaults come back via RETURNING in the
    same flush), an UPDATE leaves that column's fresh value known only to
    the DB, so callers that model_validate() a mutated row need a refresh
    (same pattern as entities.py/fields.py's commit+refresh)."""
    try:
        await storage.put_object(object_key, clean, content_type)
    except Exception:
        await db.rollback()
        log.exception("map_upload_storage_failed", key=object_key)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Object storage upload failed") from None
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
    clean, content_type, width, height = await _read_validated_image(file, settings)
    map_id = uuid.uuid4()  # pre-generated: object_key known before the row exists
    object_key = svc.original_key(
        ctx.world.id, map_id, uuid.uuid4().hex[:8], svc.MAP_ALLOWED_TYPES[content_type]
    )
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
    await _store_and_flag(db, enqueue, world_map, object_key, clean, content_type)
    return WorldMapOut.model_validate(world_map)


@router.get("")
async def list_world_maps(ctx: Viewer, db: DbSession) -> list[WorldMapListItem]:
    rows = await db.scalars(
        select(WorldMap)
        .where(WorldMap.world_id == ctx.world.id)
        .order_by(WorldMap.sort_order, WorldMap.created_at)
    )
    counts = await svc.pin_counts(db, ctx.world.id)
    return [
        WorldMapListItem(
            **WorldMapOut.model_validate(m).model_dump(), pin_count=counts.get(m.id, 0)
        )
        for m in rows.all()
    ]


@router.get("/{map_id}")
async def get_world_map(map_id: uuid.UUID, ctx: Viewer, db: DbSession) -> WorldMapOut:
    world_map = await svc.get_map_in_world(db, ctx.world.id, map_id)
    if world_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map not found")
    return WorldMapOut.model_validate(world_map)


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
    return WorldMapOut.model_validate(world_map)


@router.delete("/{map_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_world_map(map_id: uuid.UUID, ctx: Editor, db: DbSession) -> None:
    world_map = await svc.get_map_in_world(db, ctx.world.id, map_id)
    if world_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map not found")
    keys = [k for k in (world_map.object_key, world_map.render_key, world_map.thumb_key) if k]
    await db.delete(world_map)
    await db.commit()
    for key in keys:
        try:  # AFTER commit — best-effort; an orphaned object beats a phantom row
            await storage.delete_object(key)
        except Exception:
            log.warning("map_object_delete_failed", key=key)


@router.post("/{map_id}/image")
async def replace_world_map_image(
    map_id: uuid.UUID,
    ctx: Editor,
    db: DbSession,
    settings: AppSettings,
    enqueue: Enqueuer,
    file: Annotated[UploadFile, File()],
) -> WorldMapOut:
    world_map = await svc.get_map_in_world(db, ctx.world.id, map_id)
    if world_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map not found")
    clean, content_type, width, height = await _read_validated_image(file, settings)
    old_keys = [k for k in (world_map.object_key, world_map.render_key, world_map.thumb_key) if k]
    object_key = svc.original_key(
        ctx.world.id, map_id, uuid.uuid4().hex[:8], svc.MAP_ALLOWED_TYPES[content_type]
    )
    world_map.object_key = object_key
    world_map.render_key = None
    world_map.thumb_key = None
    world_map.image_status = "pending"
    world_map.filename = (file.filename or "map")[:255]
    world_map.content_type = content_type
    world_map.size_bytes = len(clean)
    world_map.width = width
    world_map.height = height
    await _store_and_flag(db, enqueue, world_map, object_key, clean, content_type)
    for key in old_keys:
        try:  # AFTER commit — same best-effort contract as delete
            await storage.delete_object(key)
        except Exception:
            log.warning("map_object_delete_failed", key=key)
    return WorldMapOut.model_validate(world_map)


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
    return await stream_media_object(request, key, content_type, world_map.filename)


@router.get("/{map_id}/thumb")
async def get_map_thumb(
    map_id: uuid.UUID, ctx: Viewer, db: DbSession, request: Request
) -> Response:
    world_map = await svc.get_map_in_world(db, ctx.world.id, map_id)
    if world_map is None or world_map.image_status != "ready" or world_map.thumb_key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Thumbnail not ready")
    thumb_type = "image/webp" if world_map.thumb_key.endswith(".webp") else "image/jpeg"
    return await stream_media_object(
        request, world_map.thumb_key, thumb_type, f"thumb-{world_map.filename}"
    )


@router.get("/{map_id}/file")
async def get_map_file(map_id: uuid.UUID, ctx: Viewer, db: DbSession, request: Request) -> Response:
    world_map = await svc.get_map_in_world(db, ctx.world.id, map_id)
    if world_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map not found")
    return await stream_media_object(
        request, world_map.object_key, world_map.content_type, world_map.filename
    )


async def _require_map(db, world_id: uuid.UUID, map_id: uuid.UUID) -> WorldMap:
    world_map = await svc.get_map_in_world(db, world_id, map_id)
    if world_map is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Map not found")
    return world_map


async def _validate_pin_targets(
    db,
    world_id: uuid.UUID,
    host_map_id: uuid.UUID,
    entity_id: uuid.UUID | None,
    target_map_id: uuid.UUID | None,
) -> None:
    if entity_id is not None and await get_entity_in_world(db, world_id, entity_id) is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Linked entity not found in this world"
        )
    if target_map_id is not None:
        if target_map_id == host_map_id:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "A pin cannot link to its own map"
            )
        if await svc.get_map_in_world(db, world_id, target_map_id) is None:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "Target map not found in this world"
            )


async def _portrait_thumbs(
    db, entity_ids: list[uuid.UUID]
) -> dict[uuid.UUID, tuple[uuid.UUID, bool]]:
    """entity_id -> (portrait media id, thumb ready) — pin-preview enrichment."""
    if not entity_ids:
        return {}
    rows = await db.execute(
        select(Media.entity_id, Media.id, Media.thumb_status).where(
            Media.entity_id.in_(entity_ids), Media.media_role == "portrait"
        )
    )
    return {eid: (mid, ts == "ready") for eid, mid, ts in rows.all()}


def _pin_out(
    pin: MapPin,
    entity: Entity | None,
    portraits: dict[uuid.UUID, tuple[uuid.UUID, bool]],
    target_names: dict[uuid.UUID, str],
) -> MapPinOut:
    entity_out = None
    if entity is not None:
        portrait_id, thumb_ready = portraits.get(entity.id, (None, False))
        entity_out = PinEntityOut(
            id=entity.id,
            name=entity.name,
            slug=entity.slug,
            entity_type_id=entity.entity_type_id,
            summary=entity.summary,
            portrait_media_id=portrait_id,
            portrait_thumb_ready=thumb_ready,
        )
    target = None
    if pin.target_map_id is not None and pin.target_map_id in target_names:
        target = PinMapRef(id=pin.target_map_id, name=target_names[pin.target_map_id])
    return MapPinOut(
        id=pin.id,
        map_id=pin.map_id,
        x=pin.x,
        y=pin.y,
        label=pin.label,
        hidden_from_public=pin.hidden_from_public,
        entity=entity_out,
        target_map=target,
    )


async def _pins_out(db, map_id: uuid.UUID) -> list[MapPinOut]:
    rows = (
        await db.execute(
            select(MapPin, Entity)
            .outerjoin(Entity, Entity.id == MapPin.entity_id)
            .where(MapPin.map_id == map_id)
            .order_by(MapPin.created_at)
        )
    ).all()
    portraits = await _portrait_thumbs(db, [e.id for _, e in rows if e is not None])
    target_ids = {p.target_map_id for p, _ in rows if p.target_map_id is not None}
    target_names: dict[uuid.UUID, str] = {}
    if target_ids:
        target_names = dict(
            (
                await db.execute(
                    select(WorldMap.id, WorldMap.name).where(WorldMap.id.in_(target_ids))
                )
            ).all()
        )
    return [_pin_out(pin, entity, portraits, target_names) for pin, entity in rows]


@router.post("/{map_id}/pins", status_code=status.HTTP_201_CREATED)
async def create_map_pin(
    map_id: uuid.UUID, payload: MapPinCreate, ctx: Editor, db: DbSession
) -> MapPinOut:
    await _require_map(db, ctx.world.id, map_id)
    await _validate_pin_targets(db, ctx.world.id, map_id, payload.entity_id, payload.target_map_id)
    pin = MapPin(map_id=map_id, **payload.model_dump())
    db.add(pin)
    await db.commit()
    pins = await _pins_out(db, map_id)
    return next(p for p in pins if p.id == pin.id)


@router.get("/{map_id}/pins")
async def list_map_pins(map_id: uuid.UUID, ctx: Viewer, db: DbSession) -> list[MapPinOut]:
    await _require_map(db, ctx.world.id, map_id)
    return await _pins_out(db, map_id)


@router.patch("/{map_id}/pins/{pin_id}")
async def update_map_pin(
    map_id: uuid.UUID, pin_id: uuid.UUID, payload: MapPinUpdate, ctx: Editor, db: DbSession
) -> MapPinOut:
    await _require_map(db, ctx.world.id, map_id)
    pin = await db.scalar(select(MapPin).where(MapPin.id == pin_id, MapPin.map_id == map_id))
    if pin is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pin not found")
    changes = payload.model_dump(exclude_unset=True)
    merged = {
        "entity_id": changes.get("entity_id", pin.entity_id),
        "target_map_id": changes.get("target_map_id", pin.target_map_id),
        "label": changes.get("label", pin.label),
    }
    if all(v is None for v in merged.values()):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "a pin needs an entity, a target map, or a label",
        )
    await _validate_pin_targets(
        db, ctx.world.id, map_id, merged["entity_id"], merged["target_map_id"]
    )
    for field, value in changes.items():
        setattr(pin, field, value)
    await db.commit()
    pins = await _pins_out(db, map_id)
    return next(p for p in pins if p.id == pin.id)


@router.delete("/{map_id}/pins/{pin_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_map_pin(map_id: uuid.UUID, pin_id: uuid.UUID, ctx: Editor, db: DbSession) -> None:
    await _require_map(db, ctx.world.id, map_id)
    pin = await db.scalar(select(MapPin).where(MapPin.id == pin_id, MapPin.map_id == map_id))
    if pin is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pin not found")
    await db.delete(pin)
    await db.commit()


# Reverse lookup lives on the entities path family; separate router object in
# this module, registered alongside `router` in app/api/__init__.py.
entity_pins_router = APIRouter(prefix="/worlds/{world_id}", tags=["maps"])


@entity_pins_router.get("/entities/{entity_id}/map-pins")
async def list_entity_map_pins(
    entity_id: uuid.UUID, ctx: Viewer, db: DbSession
) -> list[EntityMapPinOut]:
    if await get_entity_in_world(db, ctx.world.id, entity_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    rows = (
        await db.execute(
            select(MapPin, WorldMap.name)
            .join(WorldMap, WorldMap.id == MapPin.map_id)
            .where(MapPin.entity_id == entity_id, WorldMap.world_id == ctx.world.id)
            .order_by(WorldMap.sort_order, WorldMap.created_at, MapPin.created_at)
        )
    ).all()
    return [
        EntityMapPinOut(
            id=pin.id,
            x=pin.x,
            y=pin.y,
            label=pin.label,
            map=PinMapRef(id=pin.map_id, name=map_name),
        )
        for pin, map_name in rows
    ]
