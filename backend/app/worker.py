"""arq worker: `arq app.worker.WorkerSettings` (compose `worker` service).

Job contract: failures NEVER corrupt the media row — any exception lands as
thumb_status='failed' in a fresh commit and is swallowed after logging
(deterministic terminal state; the user re-uploads rather than arq
retrying against a broken original)."""

import io
import uuid

import anyio.to_thread
import structlog
from arq.connections import RedisSettings
from PIL import Image
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.models import Media, World, WorldMap
from app.services import media as media_svc
from app.services import storage

# Importing the constant also applies services.media's Image.MAX_IMAGE_PIXELS,
# so the worker decodes under the same limit the API validated against.
from app.services.media import MAX_TOTAL_PIXELS  # noqa: F401

log = structlog.get_logger()

THUMB_MAX = 512
THUMB_QUALITY = 80
MAP_RENDER_QUALITY = 80


def _render_map_rendition(original: bytes, max_px: int) -> bytes | None:
    """Pure CPU: WebP display rendition capped at max_px on the longest side,
    or None when the original is already within the cap (serve it as-is).
    Alpha is preserved (WebP holds it)."""
    img = Image.open(io.BytesIO(original))
    if max(img.size) <= max_px:
        return None
    has_alpha = img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info)
    img = img.convert("RGBA" if has_alpha else "RGB")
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
    img = Image.open(io.BytesIO(original))
    if getattr(img, "is_animated", False):
        img.seek(0)
    has_alpha = img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info)
    buf = io.BytesIO()
    if has_alpha:
        img = img.convert("RGBA")
        img.thumbnail((THUMB_MAX, THUMB_MAX))
        img.save(buf, format="WEBP", quality=THUMB_QUALITY)
        return buf.getvalue(), "webp", "image/webp"
    img = img.convert("RGB")
    img.thumbnail((THUMB_MAX, THUMB_MAX))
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
    on_startup = startup
    on_shutdown = shutdown
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
