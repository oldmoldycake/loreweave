"""Small images with see-through pixels, in each way the accepted formats have
of saying so."""

import io
import struct
import zlib
from typing import NamedTuple

from PIL import Image

from tests import icc_profiles


class Case(NamedTuple):
    content_type: str
    data: bytes
    alpha: list[int]  # of the pixels, which are all in one row


def alpha(img: Image.Image) -> list[int]:
    key = img.info.get("transparency")
    if img.mode.startswith("I;16") and key is not None:
        # Pillow's convert() ignores the transparent colour of 16-bit images.
        return [0 if img.getpixel((x, 0)) == key else 255 for x in range(img.width)]
    # Lossy WebP thumbnails come back a few levels off.
    channel = img.convert("RGBA").getchannel("A").tobytes()
    return [0 if a < 8 else 255 if a > 247 else a for a in channel]


def _png(depth: int, color_type: int, row: bytes, width: int, key: tuple[int, ...]) -> bytes:
    """One-row PNG with a transparent colour, at bit depths Pillow can't write."""

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, 1, depth, color_type, 0, 0, 0))
        + chunk(b"tRNS", struct.pack(f">{len(key)}H", *key))
        + chunk(b"IDAT", zlib.compress(b"\0" + row))
        + chunk(b"IEND", b"")
    )


def _saved(img: Image.Image, fmt: str, **options) -> Case:
    buf = io.BytesIO()
    img.save(buf, format=fmt, **options)
    return Case(f"image/{fmt.lower()}", buf.getvalue(), alpha(Image.open(buf)))


def _row(mode: str, *pixels) -> Image.Image:
    img = Image.new(mode, (len(pixels), 1))
    for x, pixel in enumerate(pixels):
        img.putpixel((x, 0), pixel)
    return img


def _palette() -> Image.Image:
    img = _row("P", 0, 1, 2, 1)
    img.putpalette([255, 0, 0, 0, 255, 0, 0, 0, 255])
    return img


_RED, _GREEN, _BLUE = (200, 30, 30), (30, 200, 30), (30, 30, 200)
_P3 = icc_profiles.display_p3()
_GRAY = icc_profiles.linear_gray()

CASES = {
    "8-bit PNG": _saved(_palette(), "PNG", transparency=0),
    "8-bit PNG, alpha per colour": _saved(_palette(), "PNG", transparency=bytes([0, 128, 255])),
    "8-bit PNG with a profile": _saved(_palette(), "PNG", transparency=0, icc_profile=_P3),
    "8-bit PNG with a profile, alpha per colour": _saved(
        _palette(), "PNG", transparency=bytes([0, 128, 255]), icc_profile=_P3
    ),
    "GIF": _saved(_palette(), "GIF", transparency=0),
    "RGB PNG": _saved(_row("RGB", _RED, _GREEN, _BLUE, _GREEN), "PNG", transparency=_RED),
    "RGB PNG with a profile": _saved(
        _row("RGB", _RED, _GREEN, _BLUE, _GREEN), "PNG", transparency=_RED, icc_profile=_P3
    ),
    "gray PNG": _saved(_row("L", 5, 90, 200, 90), "PNG", transparency=5),
    "gray PNG with a profile": _saved(
        _row("L", 5, 90, 200, 90), "PNG", transparency=5, icc_profile=_GRAY
    ),
    "1-bit PNG": Case("image/png", _png(1, 0, b"\x50", 4, (0,)), [0, 255, 0, 255]),
    "1-bit PNG, white see-through": Case(
        "image/png", _png(1, 0, b"\x50", 4, (1,)), [255, 0, 255, 0]
    ),
    "2-bit PNG": Case("image/png", _png(2, 0, b"\x1b", 4, (1,)), [255, 0, 255, 255]),
    "4-bit PNG": Case("image/png", _png(4, 0, b"\x5a\x0f", 4, (5,)), [0, 255, 255, 255]),
    "16-bit gray PNG": Case(
        "image/png",
        _png(16, 0, struct.pack(">4H", 1000, 1001, 60000, 1000), 4, (1000,)),
        [0, 255, 255, 0],
    ),
    "16-bit RGB PNG": Case(
        "image/png",
        _png(16, 2, struct.pack(">12H", *[0x1234] * 3, *[0x8000] * 9), 4, (0x1234,) * 3),
        [0, 255, 255, 255],
    ),
    "RGBA PNG with a profile": _saved(
        _row("RGBA", (*_RED, 0), (*_GREEN, 128), (*_BLUE, 255), (*_RED, 0)),
        "PNG",
        icc_profile=_P3,
    ),
    "LA PNG with a profile": _saved(
        _row("LA", (5, 0), (90, 128), (200, 255), (5, 0)), "PNG", icc_profile=_GRAY
    ),
    "WebP": _saved(
        _row("RGBA", (*_RED, 0), (*_GREEN, 255), (*_BLUE, 255), (*_RED, 0)), "WEBP", lossless=True
    ),
}
