import uuid
from datetime import datetime
from typing import Annotated

import structlog
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    HTTPException,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import Response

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
from app.models import World
from app.schemas.world import WorldCreate, WorldOut, WorldTransfer, WorldUpdate
from app.services import media as media_svc
from app.services import storage
from app.services import worlds as worlds_service
from app.services.jobs import Enqueuer

log = structlog.get_logger()

router = APIRouter(prefix="/worlds", tags=["worlds"], route_class=upload_route("map_max_bytes"))

Owner = Annotated[WorldContext, Depends(require_world_access("owner"))]
Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]
Viewer = Annotated[WorldContext, Depends(require_world_access())]
AppSettings = Annotated[Settings, Depends(get_settings)]


def world_out(
    world: World,
    role: str,
    entity_count: int,
    hidden_entity_count: int,
    last_entity_edit: datetime | None,
) -> WorldOut:
    """`role` is the caller's, not the world's — so no from_attributes here."""
    return WorldOut(
        id=world.id,
        name=world.name,
        slug=world.slug,
        description=world.description,
        mood=world.mood,
        owner_id=world.owner_id,
        published=world.published,
        role=role,
        entity_count=entity_count,
        hidden_entity_count=hidden_entity_count,
        last_entity_edit=last_entity_edit,
        cover_status=world.cover_status,
        cover_version=worlds_service.cover_version(world),
        created_at=world.created_at,
        updated_at=world.updated_at,
    )


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_world(payload: WorldCreate, user: CurrentUser, db: DbSession) -> WorldOut:
    world = await worlds_service.create_world(
        db, user, name=payload.name, description=payload.description
    )
    # A brand-new world cannot have entities yet — no query needed.
    return world_out(world, "owner", 0, 0, None)


@router.get("")
async def list_worlds(user: CurrentUser, db: DbSession) -> list[WorldOut]:
    rows = await worlds_service.list_worlds_for_user(db, user)
    return [world_out(world, role, ec, hec, led) for world, role, ec, hec, led in rows]


@router.get("/{world_id}")
async def get_world(ctx: Viewer, db: DbSession) -> WorldOut:
    ec, hec, led = await worlds_service.world_stats(db, ctx.world.id)
    return world_out(ctx.world, ctx.role, ec, hec, led)


@router.patch("/{world_id}")
async def update_world(payload: WorldUpdate, ctx: Editor, db: DbSession) -> WorldOut:
    if payload.published is not None:
        if ctx.role != "owner":
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the owner can change publishing")
        ctx.world.published = payload.published
    # The slug stays as it was, so that public links keep working.
    if payload.name is not None:
        ctx.world.name = payload.name
    if payload.description is not None:
        ctx.world.description = payload.description
    if payload.mood is not None:
        ctx.world.mood = payload.mood
    await db.commit()
    await db.refresh(ctx.world)
    ec, hec, led = await worlds_service.world_stats(db, ctx.world.id)
    return world_out(ctx.world, ctx.role, ec, hec, led)


@router.post("/{world_id}/transfer")
async def transfer_world(
    payload: WorldTransfer, ctx: Owner, user: CurrentUser, db: DbSession
) -> WorldOut:
    """Makes another member the owner, and the caller an editor."""
    try:
        role = await worlds_service.transfer_world(db, ctx.world, user.id, payload.user_id)
    except worlds_service.NotTheOwnerError:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient role") from None
    except worlds_service.NotAMemberError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Member not found") from None
    await db.refresh(ctx.world)
    ec, hec, led = await worlds_service.world_stats(db, ctx.world.id)
    return world_out(ctx.world, role, ec, hec, led)


@router.delete("/{world_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_world(ctx: Owner, db: DbSession, background: BackgroundTasks) -> None:
    keys = await worlds_service.delete_world(db, ctx.world.id)
    # After the response: a big world can have thousands of files.
    background.add_task(media_svc.delete_objects, keys)


async def _read_validated_cover(file: UploadFile, settings: Settings) -> tuple[bytes, str]:
    """Sanitize + validate a cover upload → (clean bytes, content_type). Same
    contract as maps' _read_validated_image, minus the intrinsic dimensions a
    map needs for pin normalization (a cover is never pinned). Reuses the maps
    byte/pixel caps — a cover runs as large as a map. Raises 415/413/422."""
    content_type = (file.content_type or "").lower()
    if content_type not in worlds_service.COVER_ALLOWED_TYPES:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "Only JPEG, PNG and WebP images are accepted for covers",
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
    return clean, content_type


@router.post("/{world_id}/cover")
async def upload_world_cover(
    ctx: Editor,
    user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
    enqueue: Enqueuer,
    file: Annotated[UploadFile, File()],
) -> WorldOut:
    """Set (or replace) the world's cover. Same put -> commit -> enqueue flow
    as a map upload: the original is streamable immediately; a worker renders
    the thumb. Every upload writes a fresh {rev} key, so the guarded worker
    UPDATE can tell a stale render from the current one. Replacing collects
    the old keys and deletes their objects only AFTER the commit lands."""
    # Cleaning may wait its turn for a while: hold no database connection
    # meanwhile, and check again what may have changed.
    await db.commit()
    clean, content_type = await _read_validated_cover(file, settings)
    ctx = await check_still_editor(ctx.world.id, user, db)
    object_key = worlds_service.cover_original_key(
        ctx.world.id, uuid.uuid4().hex[:8], worlds_service.COVER_ALLOWED_TYPES[content_type]
    )
    await db.commit()  # storage may take long, too
    try:
        await storage.put_object(object_key, clean, content_type)
    except Exception:
        log.exception("cover_upload_storage_failed", key=object_key)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Object storage upload failed") from None
    # Read afresh, and locked until the commit: the worker or another upload may
    # have changed the row, and with it which objects are old. Only now, so that
    # nobody has to wait for storage to edit the world.
    await db.get(World, ctx.world.id, populate_existing=True, with_for_update=True)
    try:
        ctx = await check_still_editor(ctx.world.id, user, db)
    except HTTPException:
        await db.rollback()
        await media_svc.delete_objects([object_key])
        raise
    world = ctx.world
    old_keys = [k for k in (world.cover_object_key, world.cover_thumb_key) if k]
    world.cover_object_key = object_key
    world.cover_thumb_key = None
    world.cover_status = "pending"
    await db.commit()
    await db.refresh(world)
    enqueued = await enqueue("process_cover_image", str(world.id))
    if not enqueued:
        log.warning("cover_process_enqueue_failed", world_id=str(world.id))
        world.cover_status = "failed"
        await db.commit()
        await db.refresh(world)
    ec, hec, led = await worlds_service.world_stats(db, world.id)
    await db.commit()  # storage may take long: hold no database connection meanwhile
    await media_svc.delete_objects(old_keys)
    return world_out(world, ctx.role, ec, hec, led)


@router.delete("/{world_id}/cover", status_code=status.HTTP_204_NO_CONTENT)
async def delete_world_cover(ctx: Editor, db: DbSession) -> None:
    # Locked until the commit, as in upload_world_cover: a worker or an upload
    # finishing meanwhile would leave objects behind.
    world = await db.get(World, ctx.world.id, populate_existing=True, with_for_update=True)
    if world is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "World not found")
    if world.cover_object_key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No cover image")
    keys = [k for k in (world.cover_object_key, world.cover_thumb_key) if k]
    world.cover_object_key = None
    world.cover_thumb_key = None
    world.cover_status = None
    await db.commit()
    await media_svc.delete_objects(keys)


@router.get("/{world_id}/cover")
async def get_world_cover(ctx: Viewer, db: DbSession, request: Request) -> Response:
    world = ctx.world
    if world.cover_object_key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No cover image")
    # The original serves as the hero display (there is no separate render
    # rendition) — streamable as soon as the key is stamped, like a map /file.
    ext = world.cover_object_key.rsplit(".", 1)[-1]
    return await stream_media_object(
        request,
        db,
        world.cover_object_key,
        worlds_service.cover_content_type(world.cover_object_key),
        f"cover.{ext}",
    )


@router.get("/{world_id}/cover/thumb")
async def get_world_cover_thumb(ctx: Viewer, db: DbSession, request: Request) -> Response:
    world = ctx.world
    if world.cover_status != "ready" or world.cover_thumb_key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Cover thumbnail not ready")
    thumb_type = "image/webp" if world.cover_thumb_key.endswith(".webp") else "image/jpeg"
    ext = "webp" if world.cover_thumb_key.endswith(".webp") else "jpg"
    return await stream_media_object(
        request, db, world.cover_thumb_key, thumb_type, f"cover-thumb.{ext}"
    )
