"""arq worker: `arq app.worker.WorkerSettings` (compose `worker` service).

Job contract: failures NEVER corrupt the media row — any exception lands as
thumb_status='failed' in a fresh commit and is swallowed after logging
(deterministic terminal state; the user re-uploads rather than arq
retrying against a broken original). A job that never gets that far, because
the worker was killed or the queue was lost, is rescue_stuck_images' to fix."""

import io
import uuid
from datetime import timedelta

import anyio.to_thread
import structlog
from arq import ArqRedis, cron
from arq.constants import default_queue_name, job_key_prefix
from arq.jobs import DeserializationError, deserialize_job_raw
from PIL import Image, ImageMath
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.models import Media, World, WorldMap
from app.services import auth as auth_svc
from app.services import media as media_svc
from app.services import storage
from app.services.jobs import deserialize_job, redis_settings, serialize_job

# Importing the constant also applies services.media's Image.MAX_IMAGE_PIXELS,
# so the worker decodes under the same limit the API validated against.
from app.services.media import MAX_TOTAL_PIXELS  # noqa: F401

log = structlog.get_logger()

THUMB_MAX = 512
THUMB_QUALITY = 80
MAP_RENDER_QUALITY = 80


def _eight_bit_gray(img: Image.Image) -> Image.Image:
    """A 16-bit gray image scaled to 8 bits. convert() alone would clip every
    value over 255 to white."""
    key = img.info.pop("transparency", None)
    gray = img.point(lambda value: value * (1 / 256)).convert("L")
    if key is not None:
        # A strip at a time: comparing takes several 32-bit copies of its input.
        opaque = Image.new("L", img.size)
        for top in range(0, img.height, 256):
            strip = img.crop((0, top, img.width, min(top + 256, img.height)))
            mask = ImageMath.lambda_eval(
                lambda args: args["convert"]((args["image"] != key) * 255, "L"),
                image=strip.convert("I"),
            )
            opaque.paste(mask, (0, top))
        gray.putalpha(opaque)
    return gray


def _for_rendering(img: Image.Image) -> Image.Image:
    """As RGBA if any of it can be see-through, else RGB."""
    mode = "RGBA" if img.has_transparency_data else "RGB"
    if img.mode.startswith("I;16"):
        img = _eight_bit_gray(img)
    return img.convert(mode)


def _render_map_rendition(original: bytes, max_px: int) -> bytes | None:
    """Pure CPU: WebP display rendition capped at max_px on the longest side,
    or None when the original is already within the cap (serve it as-is).
    Alpha is preserved (WebP holds it)."""
    img = media_svc.open_image(original)
    if max(img.size) <= max_px:
        return None
    img = _for_rendering(img)
    scale = max_px / max(img.size)
    img = img.resize(
        (max(1, round(img.size[0] * scale)), max(1, round(img.size[1] * scale))),
        Image.LANCZOS,
    )
    buf = io.BytesIO()
    img.save(buf, format="WEBP", quality=MAP_RENDER_QUALITY)
    return buf.getvalue()


def _render_thumbnail(original: bytes) -> tuple[bytes, str, str]:
    """Pure CPU: original bytes → (thumb bytes, ext, content type).
    Alpha → WebP (JPEG can't hold it); else RGB JPEG. Animated → frame 0."""
    img = media_svc.open_image(original)
    if getattr(img, "is_animated", False):
        img.seek(0)
    img = _for_rendering(img)
    img.thumbnail((THUMB_MAX, THUMB_MAX))
    buf = io.BytesIO()
    if img.mode == "RGBA":
        img.save(buf, format="WEBP", quality=THUMB_QUALITY)
        return buf.getvalue(), "webp", "image/webp"
    img.save(buf, format="JPEG", quality=THUMB_QUALITY)
    return buf.getvalue(), "jpg", "image/jpeg"


async def generate_thumbnail(ctx: dict, media_id: str) -> None:
    sessionmaker = ctx["sessionmaker"]
    async with sessionmaker() as db:
        media = await db.scalar(select(Media).where(Media.id == uuid.UUID(media_id)))
        if media is None:  # deleted before the job ran — nothing to do
            return
        try:
            original = await storage.get_object_bytes(media.object_key)
            thumb, ext, content_type = await anyio.to_thread.run_sync(_render_thumbnail, original)
            thumb_key = f"worlds/{media.world_id}/media/{media.id}/thumb.{ext}"
            await storage.put_object(thumb_key, thumb, content_type)
            # Guarded UPDATE, not attribute writes: if delete_media raced
            # ahead and removed the row while we rendered, this matches 0
            # rows — don't resurrect it, and the thumb we just uploaded is
            # now referenced by nothing (see cleanup below).
            result = await db.execute(
                update(Media)
                .where(Media.id == uuid.UUID(media_id))
                .values(thumb_key=thumb_key, thumb_status="ready")
            )
            await db.commit()
            if result.rowcount == 0:
                log.info("thumbnail_stale_rev_skipped", media_id=media_id, keys=[thumb_key])
                await media_svc.delete_objects([thumb_key])
        except Exception:
            log.exception("thumbnail_failed", media_id=media_id)
            await db.rollback()
            # Explicit UPDATE, not attribute writes: rollback expired the
            # instance, and touching expired attributes outside a flush is
            # an async lazy-load hazard.
            await db.execute(
                update(Media).where(Media.id == uuid.UUID(media_id)).values(thumb_status="failed")
            )
            await db.commit()


async def process_map_image(ctx: dict, map_id: str) -> None:
    """Rendition + thumb for a world map. Same terminal-failure contract as
    generate_thumbnail: any exception -> image_status='failed', fresh commit."""
    sessionmaker = ctx["sessionmaker"]
    async with sessionmaker() as db:
        world_map = await db.scalar(select(WorldMap).where(WorldMap.id == uuid.UUID(map_id)))
        if world_map is None:  # deleted before the job ran
            return
        expected_key = world_map.object_key
        try:
            original = await storage.get_object_bytes(world_map.object_key)
            max_px = get_settings().map_render_max_px
            rendition = await anyio.to_thread.run_sync(_render_map_rendition, original, max_px)
            thumb, ext, thumb_type = await anyio.to_thread.run_sync(_render_thumbnail, original)
            base = world_map.object_key.rsplit("/", 1)[0]  # .../{map_id}/{rev}
            render_key = None
            if rendition is not None:
                render_key = f"{base}/render.webp"
                await storage.put_object(render_key, rendition, "image/webp")
            thumb_key = f"{base}/thumb.{ext}"
            await storage.put_object(thumb_key, thumb, thumb_type)
            written_keys = [k for k in (render_key, thumb_key) if k]
            # Guarded UPDATE: if a concurrent replace_world_map_image swapped
            # object_key while we rendered, our outputs describe the OLD
            # image — don't stamp them onto the new one (the replace already
            # re-enqueued a job for it).
            result = await db.execute(
                update(WorldMap)
                .where(WorldMap.id == uuid.UUID(map_id), WorldMap.object_key == expected_key)
                .values(render_key=render_key, thumb_key=thumb_key, image_status="ready")
            )
            await db.commit()
            if result.rowcount == 0:
                # The row was replaced or deleted while we rendered. The
                # objects we just uploaded are referenced by nothing — no
                # later delete path can find them, since the row that named
                # them is gone.
                log.info("map_render_stale_rev_skipped", map_id=map_id, keys=written_keys)
                await media_svc.delete_objects(written_keys)
        except Exception:
            log.exception("map_render_failed", map_id=map_id)
            await db.rollback()
            await db.execute(
                update(WorldMap)
                .where(WorldMap.id == uuid.UUID(map_id), WorldMap.object_key == expected_key)
                .values(image_status="failed")
            )
            await db.commit()


async def process_cover_image(ctx: dict, world_id: str) -> None:
    """Thumb for a world cover. Cloned from process_map_image with the same
    guarded-UPDATE and terminal-failure contract, minus the display rendition:
    a cover has no cover_render_key column — its hero serves the original — so
    the only rendition output is the thumb."""
    sessionmaker = ctx["sessionmaker"]
    async with sessionmaker() as db:
        world = await db.scalar(select(World).where(World.id == uuid.UUID(world_id)))
        # Deleted, or the cover was cleared/replaced-to-nothing before the job
        # ran — nothing to render.
        if world is None or world.cover_object_key is None:
            return
        expected_key = world.cover_object_key
        try:
            original = await storage.get_object_bytes(world.cover_object_key)
            thumb, ext, thumb_type = await anyio.to_thread.run_sync(_render_thumbnail, original)
            base = world.cover_object_key.rsplit("/", 1)[0]  # .../cover/{rev}
            thumb_key = f"{base}/thumb.{ext}"
            await storage.put_object(thumb_key, thumb, thumb_type)
            # Guarded UPDATE: if a concurrent upload_world_cover swapped
            # cover_object_key while we rendered, our thumb describes the OLD
            # image — don't stamp it onto the new one (the replace already
            # re-enqueued a job for it).
            result = await db.execute(
                update(World)
                .where(World.id == uuid.UUID(world_id), World.cover_object_key == expected_key)
                .values(cover_thumb_key=thumb_key, cover_status="ready")
            )
            await db.commit()
            if result.rowcount == 0:
                # Row replaced or cover cleared while we rendered: the thumb we
                # just uploaded is referenced by nothing — no later delete path
                # can find it, so clean it back out here.
                log.info("cover_render_stale_rev_skipped", world_id=world_id, keys=[thumb_key])
                await media_svc.delete_objects([thumb_key])
        except Exception:
            log.exception("cover_render_failed", world_id=world_id)
            await db.rollback()
            await db.execute(
                update(World)
                .where(World.id == uuid.UUID(world_id), World.cover_object_key == expected_key)
                .values(cover_status="failed")
            )
            await db.commit()


# Longer than an upload can take between saving its row and queueing its job.
STUCK_AFTER = timedelta(minutes=5)

# job, status column, column naming the uploaded file, when that last changed
_IMAGE_JOBS = (
    (generate_thumbnail, Media.thumb_status, Media.object_key, Media.created_at),
    (process_map_image, WorldMap.image_status, WorldMap.object_key, WorldMap.updated_at),
    (process_cover_image, World.cover_status, World.cover_object_key, World.updated_at),
)


async def _queued_jobs(redis: ArqRedis) -> set[tuple]:
    """(function name, first argument) of every job waiting or running, except
    those arq will drop because it can't read them."""
    ids = await redis.zrange(default_queue_name, 0, -1)
    if not ids:
        return set()
    queued, unreadable = set(), 0
    for data in await redis.mget([job_key_prefix.encode() + job_id for job_id in ids]):
        if data is None:  # waited over a day, so arq will drop it too
            continue
        try:
            name, args, *_ = deserialize_job_raw(data, deserializer=deserialize_job)
        except DeserializationError:
            unreadable += 1
            continue
        queued.add((name, *args[:1]))
    if unreadable:
        log.warning("unreadable_jobs_in_queue", count=unreadable)
    return queued


# In the id of a job queued by the rescue, ahead of the key of its image.
_RESCUE = ":rescue:"


def _rescue_marker(object_key: str) -> str:
    return f"loreweave:rescue-started:{object_key}"


async def note_rescue(ctx: dict) -> None:
    """Runs before every job, and notes if it's an image's second try. Done here
    rather than when the job is queued: one that was lost on the way, or dropped
    by a worker of another version, says nothing about the image."""
    _, _, object_key = ctx["job_id"].partition(_RESCUE)
    if object_key:
        await ctx["redis"].set(_rescue_marker(object_key), 1, ex=timedelta(days=7))


async def rescue_stuck_images(ctx: dict) -> None:
    """Finds images still 'pending' although their job is gone: Redis lost it,
    no worker could read it, the worker was off for over a day, or every try was
    cut short (out of memory, or over arq's time limit). Each gets one more job.
    If a worker starts on that one and it disappears too, the image is marked
    'failed', so that a file which kills the worker can't keep doing so."""
    redis: ArqRedis = ctx["redis"]
    # One worker at a time, or a second could take the job this one is about
    # to queue for a lost one.
    if not await redis.set("loreweave:rescue-lock", 1, nx=True, ex=60):
        return
    # Read before the rows: a job that finishes in between is then still in
    # here, rather than looking lost.
    queued = await _queued_jobs(redis)
    async with ctx["sessionmaker"]() as db:
        for job, status, object_key, changed_at in _IMAGE_JOBS:
            model, name = status.class_, job.__name__
            stuck = await db.execute(
                select(model.id, object_key).where(
                    status == "pending", changed_at < func.now() - STUCK_AFTER
                )
            )
            for row_id, key in stuck.all():
                if (name, str(row_id)) in queued:
                    continue
                if not await redis.exists(_rescue_marker(key)):
                    log.warning("stuck_image_requeued", job=name, id=str(row_id))
                    job_id = f"{uuid.uuid4().hex}{_RESCUE}{key}"
                    await redis.enqueue_job(name, str(row_id), _job_id=job_id)
                    continue
                log.error("stuck_image_given_up", job=name, id=str(row_id))
                await db.execute(
                    update(model)
                    .where(model.id == row_id, object_key == key, status == "pending")
                    .values({status: "failed"})
                )
                await db.commit()


async def delete_expired_sessions(ctx: dict) -> None:
    async with ctx["sessionmaker"]() as db:
        deleted = await auth_svc.delete_expired_sessions(db)
    if deleted:
        log.info("expired_sessions_deleted", count=deleted)


async def startup(ctx: dict) -> None:
    settings = get_settings()
    configure_logging(settings.log_level)
    engine = create_async_engine(settings.database_url)
    ctx["engine"] = engine
    ctx["sessionmaker"] = async_sessionmaker(engine, expire_on_commit=False)


async def shutdown(ctx: dict) -> None:
    await ctx["engine"].dispose()


class WorkerSettings:
    functions = [generate_thumbnail, process_map_image, process_cover_image]
    cron_jobs = [
        cron(rescue_stuck_images, minute=set(range(0, 60, 5)), run_at_startup=True),
        cron(delete_expired_sessions, hour=3, minute=17, run_at_startup=True),
    ]
    on_startup = startup
    on_shutdown = shutdown
    on_job_start = note_rescue
    redis_settings = redis_settings()
    job_serializer = serialize_job
    job_deserializer = deserialize_job
    # One job at a time: each may decode an image of half a gigabyte or more.
    max_jobs = 1
