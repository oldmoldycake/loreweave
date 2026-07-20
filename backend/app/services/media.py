import io
import uuid

from PIL import Image, ImageOps
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Media

# Raised deliberately: a legitimate 16384x16384 map is ~268 MP, over
# Pillow's ~178 MP decompression-bomb default. The guard is still on (just
# higher) — sanitize_image's max_px parameter is the actual per-side
# dimension guard every upload path enforces at this single choke point;
# this constant only has to be large enough to let a valid image through
# to that check without tripping Pillow's own bomb guard first.
Image.MAX_IMAGE_PIXELS = 300_000_000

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


def sanitize_image(data: bytes, declared_type: str, *, max_px: int) -> bytes:
    """Two-factor validation + metadata strip. Pure CPU — callers offload
    via anyio.to_thread (use functools.partial for the max_px kwarg, since
    run_sync only forwards positional args). Raises ValueError with a
    user-facing message.

    - verify() checks structure; Pillow's MAX_IMAGE_PIXELS bomb guard stays
      on (a bomb raises here → 422 upstream).
    - The sniffed format must equal the declared type (spoof-proofing).
    - max_px is the single per-side dimension choke point for every upload
      path (entity media and world maps alike) — a byte cap alone doesn't
      bound decode cost, since a tiny highly-compressible image can still
      claim an enormous canvas. Checked before the animated branch below,
      so GIF/animated-WebP pass-through is covered too.
    - Animated images (GIF / animated WebP) pass through UN-re-encoded:
      re-encoding keeps only frame one, and GIF has no EXIF; animated-WebP
      EXIF is an accepted gap.
    - Otherwise: bake orientation (exif_transpose), drop info{} (Pillow's
      encoders embed info['exif']/info['icc_profile'] if present), re-save
      in the ORIGINAL format.
    """
    try:
        probe = Image.open(io.BytesIO(data))
        probe.verify()  # invalidates `probe` — reopen below
    except Exception as exc:
        raise ValueError("File is not a valid image") from exc
    img = Image.open(io.BytesIO(data))
    sniffed = _PIL_FORMAT_TO_TYPE.get(img.format or "")
    if sniffed != declared_type:
        raise ValueError("File content does not match its declared type")
    if img.size[0] > max_px or img.size[1] > max_px:
        raise ValueError(f"Image exceeds the {max_px}px per-side limit")
    if getattr(img, "is_animated", False):
        return data
    fmt = img.format  # capture BEFORE transforms reset it
    img = ImageOps.exif_transpose(img)
    img.info = {}
    buf = io.BytesIO()
    if fmt == "JPEG":
        img.save(buf, format="JPEG", quality=95)
    elif fmt == "PNG":
        img.save(buf, format="PNG")
    elif fmt == "WEBP":
        # Re-encode is q95 lossy; a lossless-WebP original loses that
        # property — accepted tradeoff for guaranteed metadata stripping.
        img.save(buf, format="WEBP", quality=95)
    else:  # static GIF
        img.save(buf, format="GIF")
    return buf.getvalue()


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
