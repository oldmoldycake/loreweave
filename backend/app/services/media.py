import functools
import hashlib
import io
import uuid
from collections.abc import Callable

import anyio
import anyio.to_thread
import structlog
from PIL import Image, ImageChops, ImageCms, ImageOps
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Media
from app.services import storage
from app.services.animations import strip_metadata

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

# A decoded image holds up to 4 bytes per pixel: one at the total limit takes
# about half a gigabyte, and twice that while cleaning has to copy it (to turn a
# photo upright, for one). So images over this size are decoded one at a time in
# the whole process, smaller ones a few at a time.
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


# Red, green and blue in steps over their whole range, to try a profile on.
_PROBE = Image.frombytes(
    "RGB",
    (9**3, 1),
    bytes(level * 255 // 8 for n in range(9**3) for level in (n // 81, n // 9 % 9, n % 9)),
)
_RAMP = Image.frombytes("L", (256, 1), bytes(range(256)))


# Only profiles made of a matrix and curves are used: what phones, cameras and
# the usual editing spaces write. For the tables other profiles carry, littlecms
# sets the memory and work by what a profile declares, not by what it holds.
_MAX_PROFILE_BYTES = 1024 * 1024
_MAX_TAGS = 100  # as many as littlecms reads
_TABLE_TAGS = {b"A2B", b"B2A", b"D2B", b"B2D"}  # each followed by a number
# (colour space in the header, tags that make up the matrix and curves)
_RGB_PROFILE = (b"RGB ", {b"rXYZ", b"gXYZ", b"bXYZ", b"rTRC", b"gTRC", b"bTRC"})
_GRAY_PROFILE = (b"GRAY", {b"kTRC"})
_PROFILE_FOR_MODE = {
    "RGB": _RGB_PROFILE,
    "RGBA": _RGB_PROFILE,
    "P": _RGB_PROFILE,
    "L": _GRAY_PROFILE,
    "LA": _GRAY_PROFILE,
}


def _is_usable(profile: bytes, mode: str) -> bool:
    """Judged from the header and the table of tags alone, before anything parses
    the profile."""
    if mode not in _PROFILE_FOR_MODE or len(profile) > _MAX_PROFILE_BYTES:
        return False
    space, needed = _PROFILE_FOR_MODE[mode]
    count = int.from_bytes(profile[128:132])
    end = 132 + 12 * count  # a signature, offset and size for each tag
    if count > _MAX_TAGS or len(profile) < end:
        return False
    tags = {profile[at : at + 4] for at in range(132, end, 12)}
    return (
        profile[16:20] == space
        and needed <= tags
        and not any(tag[:3] in _TABLE_TAGS for tag in tags)
    )


def _check_white(color: float | tuple[int, ...] | None) -> None:
    """A damaged profile can still parse, and turn the picture black or tint it.
    White, which a sound one leaves white, gives that away."""
    levels = color if isinstance(color, tuple) else (color,)
    if any(level is None or level < 255 - 40 for level in levels):
        raise ValueError(f"it turns white into {color}")


def _to_srgb(profile: bytes, mode: str, out_mode: str) -> ImageCms.ImageCmsTransform:
    return ImageCms.buildTransform(
        ImageCms.ImageCmsProfile(io.BytesIO(profile)),
        ImageCms.createProfile("sRGB"),
        mode,
        out_mode,
    )


def _nearly_equal(a: Image.Image, b: Image.Image) -> bool:
    """No level of any channel differs by more than rounding."""
    difference = ImageChops.difference(a, b)
    return all(difference.getchannel(band).getextrema()[1] <= 1 for band in a.getbands())


def _convert_to_srgb(img: Image.Image) -> Image.Image:
    """The image with its pixels as sRGB, read through its colour profile, which
    is about to be dropped. Changes `img` itself where it can, to hold no second
    copy. Left as it is when there's nothing to convert: no profile, one that's
    sRGB under whatever name, or one that's broken or not used (see _is_usable).
    CMYK is left as it is, and so are 16-bit images: they're mostly data, such as
    heightmaps."""
    profile = img.info.get("icc_profile")
    if not profile:
        return img
    if not _is_usable(profile, img.mode):
        log.info("colour_profile_ignored", mode=img.mode, error="not a matrix profile we use")
        return img
    try:
        if img.mode in ("L", "LA"):
            # One channel in, so a lookup table does it and the image stays gray.
            table = _to_srgb(profile, "L", "RGB").apply(_RAMP).getchannel("G")
            if _nearly_equal(table, _RAMP):
                return img
            _check_white(table.getpixel((255, 0)))
            # The transparent gray would no longer match, and other grays could
            # turn into it: say which pixels are see-through in an alpha channel.
            if "transparency" in img.info:
                img = img.convert("LA")
            alpha_table = bytes(range(256)) if img.mode == "LA" else b""
            return img.point(list(table.tobytes() + alpha_table))
        transform = _to_srgb(profile, "RGB", "RGB")
        converted = transform.apply(_PROBE)
        if _nearly_equal(converted, _PROBE):
            return img
        _check_white(converted.getpixel((converted.width - 1, 0)))  # white is last
        if img.mode == "P":
            # Converting the palette converts every pixel.
            colors = bytes(img.getpalette("RGB") or [])
            palette = Image.frombytes("RGB", (len(colors) // 3, 1), colors)
            transform.apply_in_place(palette)
            img.putpalette(palette.tobytes())
            return img
        if img.mode == "RGB" and "transparency" in img.info:
            img = img.convert("RGBA")  # as for gray above
        if img.mode == "RGBA":
            transform = _to_srgb(profile, "RGBA", "RGBA")
        transform.apply_in_place(img)
    except (OSError, ValueError, TypeError, ImageCms.PyCMSError) as exc:
        log.info("colour_profile_ignored", mode=img.mode, error=str(exc))
    return img


def _fix_transparent_color(img: Image.Image, data: bytes) -> None:
    """Pillow reads 2 and 4-bit gray and 16-bit RGB PNGs as 8-bit, but leaves
    the transparent colour as the file has it, where it matches the wrong pixels
    or none."""
    key = img.info.get("transparency")
    if img.format != "PNG" or key is None:
        return
    depth, color_type = data[24], data[25]  # from the header chunk, always first
    if color_type == 0 and depth in (2, 4):
        img.info["transparency"] = key * (255 // (2**depth - 1))
    elif color_type == 2 and depth == 16:
        img.info["transparency"] = tuple(value >> 8 for value in key)


def _is_animated(img: Image.Image) -> bool:
    # MPO counts as animated too, but is a photo (see _open_checked).
    if img.format == "MPO":
        return False
    try:
        return getattr(img, "is_animated", False)
    except Exception:
        # Pillow looks for the second frame of a GIF, which is cut off or damaged.
        return True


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
      animated images are covered too.
    - Animated images (GIF, PNG, WebP) are not re-encoded, which would keep
      only frame one. strip_metadata copies the parts that show the picture,
      colour profile included, and drops the rest: EXIF, with the orientation
      in it, XMP, text and comments. Frames are not decoded to check them, but
      a PNG or WebP whose parts can't be followed to its end is refused. Such
      a GIF is kept up to its last whole frame, and refused if it has none.
    - Otherwise: bake orientation (exif_transpose), convert to sRGB if there's
      a colour profile made of a matrix and curves (never CMYK), drop info{}
      except the transparency (Pillow's encoders embed info['exif'] and
      info['icc_profile'] if present), re-save in the ORIGINAL format.
    """
    img, sniffed = _open_checked(data, max_px)
    if sniffed != declared_type:
        raise ValueError("File content does not match its declared type")
    try:
        if _is_animated(img):
            return strip_metadata(data, sniffed)
        # Not every orientation needs transposing, so decode here by name.
        img.load()
        if img.mode == "P" and img.palette is None:
            raise ValueError("The palette is missing")
        _fix_transparent_color(img, data)
        # In place, or the whole image is copied even when nothing turns.
        ImageOps.exif_transpose(img, in_place=True)
    except Exception as exc:
        # The first real decode, so damage that verify() can't see lands here.
        # What Pillow raises for it varies: OSError, SyntaxError, struct.error...
        raise ValueError("File is not a valid image") from exc
    img = _convert_to_srgb(img)
    # Not metadata: it's which pixels are see-through.
    img.info = {k: v for k, v in img.info.items() if k == "transparency"}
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
    world is moved. An animated image is always cleaned: what Pillow reports is
    from its first frame, and cleaning costs it nothing. A GIF needs a whole
    frame, and ends after its last one. Same limits, and the same ValueErrors, as
    sanitize_image."""
    img, content_type = _open_checked(data, max_px)
    try:
        if _is_animated(img):
            return strip_metadata(data, content_type), content_type
        clean = img.format != "MPO" and not img.getexif() and set(img.info) <= _HARMLESS_INFO
        if clean and content_type == "image/gif":
            # Only its start was read: it may be cut off in its only frame, or
            # after the first of several.
            try:
                data = strip_metadata(data, content_type)
            except ValueError:
                clean = False  # decoding it tells if all of the picture is there
    except Exception as exc:
        raise ValueError("File is not a valid image") from exc
    if not clean:
        data = sanitize_image(data, content_type, max_px=max_px)
    return data, content_type


def image_version(object_key: str, status: str) -> str:
    """For the address of a cover or map image, which would otherwise stay the
    same when the image is replaced, or once the worker is done with it:
    browsers go on showing what they have for an address they know. A hash,
    because visitors see it and keys are internal."""
    return hashlib.sha256(f"{object_key} {status}".encode()).hexdigest()[:8]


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
