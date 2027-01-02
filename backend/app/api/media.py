import hashlib
import re
import uuid
from typing import Annotated
from urllib.parse import quote

import anyio
import structlog
from botocore.exceptions import ClientError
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
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.deps import (
    CurrentUser,
    DbSession,
    WorldContext,
    check_still_editor,
    require_world_access,
    upload_route,
)
from app.models import Media
from app.schemas.media import MediaOut, MediaRole, MediaUpdate
from app.services import media as svc
from app.services import storage
from app.services.entities import get_entity_in_world
from app.services.jobs import Enqueuer

log = structlog.get_logger()

# Two path families share this router: /entities/{entity_id}/media (attach
# to an entity) and /media/{media_id}[/file|/thumb] (manage/serve by id).
router = APIRouter(
    prefix="/worlds/{world_id}", tags=["media"], route_class=upload_route("media_max_bytes")
)

Viewer = Annotated[WorldContext, Depends(require_world_access())]
Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]
AppSettings = Annotated[Settings, Depends(get_settings)]


@router.post("/entities/{entity_id}/media", status_code=status.HTTP_201_CREATED)
async def upload_entity_media(
    entity_id: uuid.UUID,
    ctx: Editor,
    user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
    enqueue: Enqueuer,
    file: Annotated[UploadFile, File()],
    media_role: Annotated[MediaRole, Form()] = "gallery",
) -> MediaOut:
    entity = await get_entity_in_world(db, ctx.world.id, entity_id)
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    content_type = (file.content_type or "").lower()
    if content_type not in svc.ALLOWED_TYPES:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "Only JPEG, PNG, WebP and GIF images are accepted",
        )
    data = await file.read(settings.media_max_bytes + 1)
    if len(data) > settings.media_max_bytes:
        raise HTTPException(
            status.HTTP_413_CONTENT_TOO_LARGE,
            f"File exceeds the {settings.media_max_bytes}-byte limit",
        )
    if not data:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Empty file")
    # Cleaning may wait its turn for a while: hold no database connection
    # meanwhile, and check again what may have changed.
    await db.commit()
    try:
        # map_max_px is the app-wide per-side dimension ceiling for ANY
        # image upload, not just maps — see its config comment.
        clean = await svc.sanitize(data, content_type, max_px=settings.map_max_px)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    ctx = await check_still_editor(ctx.world.id, user, db)
    entity = await get_entity_in_world(db, ctx.world.id, entity_id)
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")

    # Pre-generate the id so the final object_key is known BEFORE the row
    # exists. An object_key="" placeholder + flush would INSERT the same
    # literal "" into a non-deferrable unique column, making every second
    # concurrent upload block on its flush until the first transaction
    # resolves — app-wide upload serialization.
    media_id = uuid.uuid4()
    object_key = svc.original_key(ctx.world.id, media_id, svc.ALLOWED_TYPES[content_type])
    # Before anything is changed or locked, so that nobody has to wait for
    # storage to edit the world, and without a database connection, so that
    # slow uploads don't take them all.
    await db.commit()
    try:
        await storage.put_object(object_key, clean, content_type)
    except Exception:
        log.exception("media_upload_storage_failed", key=object_key)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Object storage upload failed") from None
    committing = False
    try:
        # Read afresh, as it may be gone by now, and held until the commit so
        # that it stays. Shared: two portraits at once must both reach the
        # unique index, which turns one of them away.
        entity = await get_entity_in_world(db, ctx.world.id, entity_id, lock="shared")
        if entity is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
        await check_still_editor(ctx.world.id, user, db)
        if media_role == "portrait":
            await svc.demote_existing_portrait(db, entity.id)
        media = Media(
            id=media_id,
            world_id=ctx.world.id,
            entity_id=entity.id,
            uploader_id=user.id,
            media_role=media_role,
            sort_order=await svc.next_sort_order(db, entity.id),
            filename=(file.filename or "upload")[:255],
            content_type=content_type,
            size_bytes=len(clean),
            object_key=object_key,
        )
        db.add(media)
        await db.flush()  # what the database refuses, it refuses here
        committing = True
        await db.commit()
    except BaseException as exc:
        # Without an answer to the commit, there's no telling whether the row is
        # there or still will be. Then the file stays: one too many is better
        # than a picture without its file.
        refused = isinstance(exc, IntegrityError)
        with anyio.CancelScope(shield=True):
            await db.rollback()
            if refused or not committing:
                await svc.delete_objects([object_key])
        if refused:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "Another upload claimed the portrait slot concurrently",
            ) from None
        raise
    # Enqueue seam NEVER raises for infra failures — it returns False
    # (Redis down, pool creation failed, etc). The upload still succeeds;
    # only the thumbnail enhancement is lost, so we flip thumb_status.
    enqueued = await enqueue("generate_thumbnail", str(media.id))
    if not enqueued:
        log.warning("thumbnail_enqueue_failed", media_id=str(media.id))
        media.thumb_status = "failed"
        await db.commit()
    return MediaOut.model_validate(media)


@router.get("/entities/{entity_id}/media")
async def list_entity_media(entity_id: uuid.UUID, ctx: Viewer, db: DbSession) -> list[MediaOut]:
    if await get_entity_in_world(db, ctx.world.id, entity_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    rows = await db.scalars(
        select(Media)
        .where(Media.entity_id == entity_id, Media.world_id == ctx.world.id)
        .order_by(Media.sort_order, Media.created_at)
    )
    return [MediaOut.model_validate(m) for m in rows.all()]


@router.patch("/media/{media_id}")
async def update_media(
    media_id: uuid.UUID, payload: MediaUpdate, ctx: Editor, db: DbSession
) -> MediaOut:
    media = await svc.get_media_in_world(db, ctx.world.id, media_id)
    if media is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Media not found")
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("media_role") == "portrait" and media.media_role != "portrait":
        await svc.demote_existing_portrait(db, media.entity_id, exclude_id=media.id)
        # Flush the demote's UPDATE before setting the promote below: both
        # are same-mapper UPDATEs on independent rows in one flush, and the
        # unit of work does not guarantee their relative order (unlike the
        # upload path's INSERT+UPDATE pair). Without this, the two updates
        # can interleave as promote-then-demote and trip the partial unique
        # index on media_role='portrait' mid-flush.
        await db.flush()
    for field, value in changes.items():
        setattr(media, field, value)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Another upload claimed the portrait slot concurrently",
        ) from None
    return MediaOut.model_validate(media)


@router.delete("/media/{media_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_media(media_id: uuid.UUID, ctx: Editor, db: DbSession) -> None:
    media = await svc.get_media_in_world(db, ctx.world.id, media_id)
    if media is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Media not found")
    keys = [k for k in (media.object_key, media.thumb_key) if k]
    await db.delete(media)
    await db.commit()
    await svc.delete_objects(keys)  # AFTER commit — see delete_objects' docstring


def _etag(object_key: str) -> str:
    # Content per media id is immutable (replace = new row), so a key-derived
    # ETag is stable and always correct.
    return f'"{hashlib.sha256(object_key.encode()).hexdigest()[:32]}"'


# Anything outside printable US-ASCII, which is all a latin-1 header can
# safely carry, plus the quote/backslash that would break out of the quoted
# string and the CR/LF that would inject a header.
_UNSAFE_IN_DISPOSITION = re.compile(r'[^\x20-\x7e]|["\\]')
MAX_DISPOSITION_NAME = 150  # longer names are cut


def _content_disposition(filename: str) -> str:
    """RFC 6266: a sanitized ASCII `filename=` for old clients plus a
    `filename*=UTF-8''` with the real name.

    Starlette encodes response headers as latin-1, so interpolating a
    user-supplied filename raw raises UnicodeEncodeError and 500s every serve
    route — including the public ones, permanently, since no API exposes
    `filename` for renaming."""
    trimmed = filename[:MAX_DISPOSITION_NAME]
    fallback = _UNSAFE_IN_DISPOSITION.sub("_", trimmed) or "download"
    return f"inline; filename=\"{fallback}\"; filename*=UTF-8''{quote(trimmed, safe='')}"


# In seconds. An entity's image never changes under its address, as each one
# has an id of its own.
MEDIA_MAX_AGE = 3600


async def stream_media_object(
    request: Request,
    db: AsyncSession,
    object_key: str,
    content_type: str,
    filename: str,
    *,
    max_age: int = 0,
) -> Response:
    """Shared object-storage streaming helper: ETag/304 + StreamingResponse.
    Reused by the public media routes (app/api/public.py) — the storage
    lookup is identical there, only the visibility gate differs. Closes the
    session: call it last.

    For `max_age` seconds browsers show the image again without asking. Leave
    it at 0 where another image can take its place: they then ask each time,
    and get a 304 while it's the same."""
    headers = {
        "ETag": _etag(object_key),
        "Cache-Control": f"private, max-age={max_age}" if max_age else "private, no-cache",
        "Content-Disposition": _content_disposition(filename),
    }
    if request.headers.get("if-none-match") == headers["ETag"]:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    # Storage may take long to answer: hold no database connection meanwhile.
    await db.close()
    try:
        stream, size = await storage.open_object_stream(object_key)
    except ClientError as exc:
        if storage.is_missing(exc):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Object missing from storage") from None
        raise
    if size is not None:
        # Without it, a download that storage cuts off would look complete, and
        # browsers would keep half an image.
        headers["Content-Length"] = str(size)
    return StreamingResponse(stream, media_type=content_type, headers=headers)


@router.get("/media/{media_id}/file")
async def get_media_file(
    media_id: uuid.UUID, ctx: Viewer, db: DbSession, request: Request
) -> Response:
    media = await svc.get_media_in_world(db, ctx.world.id, media_id)
    if media is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Media not found")
    return await stream_media_object(
        request, db, media.object_key, media.content_type, media.filename, max_age=MEDIA_MAX_AGE
    )


@router.get("/media/{media_id}/thumb")
async def get_media_thumb(
    media_id: uuid.UUID, ctx: Viewer, db: DbSession, request: Request
) -> Response:
    media = await svc.get_media_in_world(db, ctx.world.id, media_id)
    if media is None or media.thumb_status != "ready" or media.thumb_key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Thumbnail not ready")
    thumb_type = "image/webp" if media.thumb_key.endswith(".webp") else "image/jpeg"
    return await stream_media_object(
        request, db, media.thumb_key, thumb_type, f"thumb-{media.filename}", max_age=MEDIA_MAX_AGE
    )
