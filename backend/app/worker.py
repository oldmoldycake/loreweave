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
from app.models import Media
from app.services import storage

log = structlog.get_logger()

THUMB_MAX = 512
THUMB_QUALITY = 80


def _render_thumbnail(original: bytes) -> tuple[bytes, str, str]:
    """Pure CPU: original bytes → (thumb bytes, ext, content type).
    Alpha → WebP (JPEG can't hold it); else RGB JPEG. Animated → frame 0."""
    img = Image.open(io.BytesIO(original))
    if getattr(img, "is_animated", False):
        img.seek(0)
    has_alpha = img.mode in ("RGBA", "LA") or (
        img.mode == "P" and "transparency" in img.info
    )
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
        media = await db.scalar(
            select(Media).where(Media.id == uuid.UUID(media_id))
        )
        if media is None:  # deleted before the job ran — nothing to do
            return
        try:
            original = await storage.get_object_bytes(media.object_key)
            thumb, ext, content_type = await anyio.to_thread.run_sync(
                _render_thumbnail, original
            )
            thumb_key = (
                f"worlds/{media.world_id}/media/{media.id}/thumb.{ext}"
            )
            await storage.put_object(thumb_key, thumb, content_type)
            media.thumb_key = thumb_key
            media.thumb_status = "ready"
            await db.commit()
        except Exception:
            log.exception("thumbnail_failed", media_id=media_id)
            await db.rollback()
            # Explicit UPDATE, not attribute writes: rollback expired the
            # instance, and touching expired attributes outside a flush is
            # an async lazy-load hazard.
            await db.execute(
                update(Media)
                .where(Media.id == uuid.UUID(media_id))
                .values(thumb_status="failed")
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
    functions = [generate_thumbnail]
    on_startup = startup
    on_shutdown = shutdown
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
