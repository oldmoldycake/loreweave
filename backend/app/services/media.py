import functools
import io
import uuid
from collections.abc import Callable

import anyio
import anyio.to_thread
import structlog
from PIL import Image, ImageOps
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Media
from app.services import storage

log = structlog.get_logger()

# The real decode-cost bound. `max_px` is PER SIDE, so it does not constrain
# total pixels: 16384x16384 fits a 16384 per-side cap while being 268 MP and
# decoding to ~574 MiB (grayscale; RGBA is ~4x that) from a 260 KB file.
# Every upload path checks this at sanitize_image's single choke point.
MAX_TOTAL_PIXELS = 120_000_000

# Kept above MAX_TOTAL_PIXELS so Pillow's own guard never fires first for an
# image we would accept — sanitize_image's explicit check is what rejects
# oversized uploads, with a message the user can act on. app/worker.py imports
# MAX_TOTAL_PIXELS from here so both processes decode under the same limit;
# the worker previously ran at Pillow's default and failed permanently on
# images the API had already accepted.
Image.MAX_IMAGE_PIXELS = MAX_TOTAL_PIXELS

# A decoded image holds up to 4 bytes per pixel, and cleaning can copy it: one
# at the total limit takes about half a gigabyte. So images over this size are
# decoded one at a time in the whole process, smaller ones a few at a time.
LARGE_IMAGE_PIXELS = 16_000_000
_large_images = anyio.CapacityLimiter(1)
_small_images = anyio.CapacityLimiter(4)

# Declared Content-Type → stored extension. SVG is deliberately excluded
# (scriptable); everything else must ALSO match Pillow's sniffed format.
ALLOWED_TYPES: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
}

_PIL_FORMAT_TO_TYPE = {
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "WEBP": "image/webp",
    "GIF": "image/gif",
}


def open_image(data: bytes) -> Image.Image:
    """Image.open limited to the formats we accept. Left alone, Pillow tries
    every parser it has (TIFF, PSD, EPS, ...) on whatever was uploaded, so a
    flaw in any of them would be reachable. Anything that opens user-supplied
    bytes must go through here."""
    return Image.open(io.BytesIO(data), formats=tuple(_PIL_FORMAT_TO_TYPE))


def _open_checked(data: bytes, max_px: int) -> tuple[Image.Image, str]:
    """The opened image and its content type, once it's known to be one we
    accept and small enough to decode."""
    try:
        probe = open_image(data)
        probe.verify()  # invalidates `probe` — reopen below
    except Image.DecompressionBombError:
        raise ValueError("Image exceeds the total-pixel limit") from None
    except Exception as exc:
        raise ValueError("File is not a valid image") from exc
    img = open_image(data)
    if img.size[0] > max_px or img.size[1] > max_px:
        raise ValueError(f"Image exceeds the {max_px}px per-side limit")
    if img.size[0] * img.size[1] > MAX_TOTAL_PIXELS:
        raise ValueError(f"Image exceeds the {MAX_TOTAL_PIXELS // 1_000_000} megapixel total limit")
    # Phones append extra pictures (depth map, preview) to a JPEG, which Pillow
    # reports as MPO. Only the first is the photo, and re-encoding drops the rest.
    fmt = "JPEG" if img.format == "MPO" else img.format
    return img, _PIL_FORMAT_TO_TYPE[fmt or ""]


def _limiter_for(data: bytes) -> anyio.CapacityLimiter:
    """By the size in the header; nothing is decoded."""
    try:
        with open_image(data) as img:
            width, height = img.size
    except Exception:
        return _small_images  # can't be opened, so whoever tries next says why
    return _large_images if width * height > LARGE_IMAGE_PIXELS else _small_images


async def decode_in_thread[T](data: bytes, work: Callable[[], T]) -> T:
    """Runs `work`, which may decode the image in `data`, in a thread once
    there's room for an image of that size."""
    limiter = await anyio.to_thread.run_sync(_limiter_for, data)
    return await anyio.to_thread.run_sync(work, limiter=limiter)


async def sanitize(data: bytes, declared_type: str, *, max_px: int) -> bytes:
    """sanitize_image, off the event loop and within the decoding limits."""
    return await decode_in_thread(
        data, functools.partial(sanitize_image, data, declared_type, max_px=max_px)
    )


def sanitize_image(data: bytes, declared_type: str, *, max_px: int) -> bytes:
    """Two-factor validation + metadata strip. Pure CPU that decodes the image:
    async code calls sanitize() instead. Raises ValueError with a user-facing
    message.

    - open_image() only tries the formats we accept.
    - verify() checks structure; Pillow's MAX_IMAGE_PIXELS bomb guard stays
      on (a bomb raises here → 422 upstream).
    - The sniffed format must equal the declared type (spoof-proofing).
    - MAX_TOTAL_PIXELS is what bounds decode cost, since a tiny
      highly-compressible image can still claim an enormous canvas; max_px
      bounds per-side geometry for every upload path (entity media and
      world maps alike). Checked before the animated branch below, so
      GIF/animated-WebP pass-through is covered too.
    - Animated images (GIF / animated WebP) pass through UN-re-encoded:
      re-encoding keeps only frame one, and GIF has no EXIF; animated-WebP
      EXIF is an accepted gap.
    - Otherwise: bake orientation (exif_transpose), drop info{} (Pillow's
      encoders embed info['exif']/info['icc_profile'] if present), re-save
      in the ORIGINAL format.
    """
    img, sniffed = _open_checked(data, max_px)
    if sniffed != declared_type:
        raise ValueError("File content does not match its declared type")
    try:
        # MPO counts as animated too, but must not skip the metadata strip.
        if img.format != "MPO" and getattr(img, "is_animated", False):
            return data
        # Not every orientation needs transposing, so decode here by name.
        img.load()
        # In place, or the whole image is copied even when nothing turns.
        ImageOps.exif_transpose(img, in_place=True)
    except Exception as exc:
        # The first real decode, so damage that verify() can't see lands here.
        # What Pillow raises for it varies: OSError, SyntaxError, struct.error...
        raise ValueError("File is not a valid image") from exc
    img.info = {}
    buf = io.BytesIO()
    if sniffed == "image/jpeg":
        img.save(buf, format="JPEG", quality=95)
    elif sniffed == "image/png":
        img.save(buf, format="PNG")
    elif sniffed == "image/webp":
        # Re-encode is q95 lossy; a lossless-WebP original loses that
        # property — accepted tradeoff for guaranteed metadata stripping.
        img.save(buf, format="WEBP", quality=95)
    else:  # static GIF
        img.save(buf, format="GIF")
    return buf.getvalue()


# What Pillow reports for an image that sanitize_image wrote: how it's encoded,
# never where or by whom it was taken.
_HARMLESS_INFO = {
    "jfif",
    "jfif_version",
    "jfif_unit",
    "jfif_density",
    "adobe",
    "adobe_transform",
    "version",
    "background",
    "loop",
    "duration",
    "timestamp",
    "extension",
    "transparency",
}


def check_stored_image(data: bytes, *, max_px: int) -> tuple[bytes, str]:
    """(image, content type) for an image that was most likely cleaned before,
    as those in a world file were. Kept as it is unless it carries metadata:
    cleaning it again would cost a JPEG or WebP quality and size every time a
    world is moved. Same limits, and the same ValueErrors, as sanitize_image."""
    img, content_type = _open_checked(data, max_px)
    try:
        clean = img.format != "MPO" and not img.getexif() and set(img.info) <= _HARMLESS_INFO
    except Exception as exc:
        raise ValueError("File is not a valid image") from exc
    if not clean:
        data = sanitize_image(data, content_type, max_px=max_px)
    return data, content_type


def original_key(world_id: uuid.UUID, media_id: uuid.UUID, ext: str) -> str:
    return f"worlds/{world_id}/media/{media_id}/original.{ext}"


async def get_media_in_world(
    db: AsyncSession, world_id: uuid.UUID, media_id: uuid.UUID
) -> Media | None:
    return await db.scalar(select(Media).where(Media.id == media_id, Media.world_id == world_id))


async def demote_existing_portrait(
    db: AsyncSession, entity_id: uuid.UUID, *, exclude_id: uuid.UUID | None = None
) -> None:
    """'Replacing swaps': the old portrait becomes gallery, never deleted."""
    query = select(Media).where(Media.entity_id == entity_id, Media.media_role == "portrait")
    if exclude_id is not None:
        query = query.where(Media.id != exclude_id)
    for row in (await db.scalars(query)).all():
        row.media_role = "gallery"


async def next_sort_order(db: AsyncSession, entity_id: uuid.UUID) -> int:
    highest = await db.scalar(
        select(func.max(Media.sort_order)).where(Media.entity_id == entity_id)
    )
    return (highest if highest is not None else -1) + 1


async def media_object_keys_for_entity(db: AsyncSession, entity_id: uuid.UUID) -> list[str]:
    """Every non-null original/thumb object key for an entity's media rows.
    Callers must collect this BEFORE deleting the entity: Media.entity_id is
    ondelete=CASCADE, so once the entity is gone these rows — the only thing
    that ever named these objects — are gone too."""
    rows = await db.execute(
        select(Media.object_key, Media.thumb_key).where(Media.entity_id == entity_id)
    )
    return [key for pair in rows.all() for key in pair if key]


async def delete_objects(keys: list[str]) -> None:
    """Best-effort object-storage cleanup for a batch of keys. Callers must
    run this AFTER their row delete commits: an orphaned object beats a
    phantom row (a failed object delete here leaves a harmless orphan,
    whereas deleting objects first and then failing the commit would leave
    live rows pointing at missing objects)."""
    at_once = anyio.Semaphore(8)

    async def _delete(key: str) -> None:
        async with at_once:
            try:
                await storage.delete_object(key)
            except Exception:
                log.warning("media_object_delete_failed", key=key)

    async with anyio.create_task_group() as tasks:
        for key in keys:
            tasks.start_soon(_delete, key)
