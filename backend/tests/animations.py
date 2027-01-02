"""Small animated images, and the same ones with metadata in every place where
their format has room for it."""

import io
import struct
import zlib
from collections.abc import Iterable
from typing import NamedTuple

from PIL import Image, ImageDraw

from tests import icc_profiles

MARK = b"SpyCam"
DURATIONS = [100, 200, 300]


class Case(NamedTuple):
    content_type: str
    clean: bytes
    tagged: bytes  # `clean` with metadata added and nothing else changed


def shown(data: bytes) -> tuple:
    """All that a viewer gets to see: size, loops, colour profile, and every
    frame with its duration."""
    img = Image.open(io.BytesIO(data))
    frames = []
    for n in range(img.n_frames):
        img.seek(n)
        pixels = img.convert("RGBA").tobytes()
        frames.append((img.info.get("duration"), pixels))
    return img.size, img.info.get("loop"), img.info.get("icc_profile"), frames


# The parts of a file, which joined together are the file again


def png_parts(data: bytes) -> list[bytes]:
    parts, at = [data[:8]], 8
    while at < len(data):
        end = at + 12 + int.from_bytes(data[at : at + 4])
        parts.append(data[at:end])
        at = end
    return parts


def webp_parts(data: bytes, start: int = 12) -> list[bytes]:
    """`start` is 24 for the parts of a frame, which has a header of its own."""
    parts, at = [data[:start]], start
    while at < len(data):
        size = int.from_bytes(data[at + 4 : at + 8], "little")
        end = at + 8 + size + size % 2
        parts.append(data[at:end])
        at = end
    return parts


def gif_parts(data: bytes) -> list[bytes]:
    def palette(flags: int) -> int:
        return 3 * 2 ** (flags % 8 + 1) if flags & 128 else 0

    at = 13 + palette(data[10])
    parts = [data[:at]]
    while data[at] != ord(";"):
        start = at
        at += 2 if data[at] == ord("!") else 11 + palette(data[at + 9])
        while data[at]:
            at += 1 + data[at]
        at += 1
        parts.append(data[start:at])
    return [*parts, data[at:]]


# Building them


def png_chunk(kind: bytes, content: bytes) -> bytes:
    checksum = zlib.crc32(kind + content)
    return struct.pack(">I", len(content)) + kind + content + struct.pack(">I", checksum)


def webp_chunk(kind: bytes, content: bytes) -> bytes:
    return kind + struct.pack("<I", len(content)) + content + bytes(len(content) % 2)


def webp_file(chunks: Iterable[bytes]) -> bytes:
    content = b"WEBP" + b"".join(chunks)
    return b"RIFF" + struct.pack("<I", len(content)) + content


def gif_extension(label: int, *blocks: bytes) -> bytes:
    content = b"".join(bytes([len(block)]) + block for block in blocks)
    return b"!" + bytes([label]) + content + b"\0"


def _exif() -> bytes:
    exif = Image.Exif()
    exif[271] = MARK.decode()  # Make
    exif.get_ifd(0x8825).update({1: "N", 2: (51.0, 30.0, 12.0), 3: "W", 4: (0.0, 7.0, 39.0)})
    return exif.tobytes().removeprefix(b"Exif\0\0")


_XMP = b"<x:xmpmeta xmlns:x='adobe:ns:meta/'>" + MARK + b"</x:xmpmeta>"


def _tagged_png(clean: bytes) -> bytes:
    signature, header, *rest = png_parts(clean)
    metadata = b"".join(
        [
            png_chunk(b"eXIf", _exif()),
            png_chunk(b"tEXt", b"Comment\0" + MARK),
            png_chunk(b"zTXt", b"Author\0\0" + zlib.compress(MARK)),
            png_chunk(b"iTXt", b"XML:com.adobe.xmp\0\0\0\0\0" + _XMP),
            png_chunk(b"tIME", bytes([7, 234, 1, 2, 3, 4, 5])),
            png_chunk(b"spYc", MARK),  # a kind nobody knows
        ]
    )
    return signature + header + b"".join(metadata + part for part in rest) + MARK


def _tagged_webp(clean: bytes) -> bytes:
    _, header, *rest = webp_parts(clean)
    metadata = webp_chunk(b"EXIF", _exif()) + webp_chunk(b"XMP ", _XMP) + webp_chunk(b"SPYC", MARK)
    flags = header[8] | 0x08 | 0x04  # has EXIF, has XMP
    chunks = [header[:8] + bytes([flags]) + header[9:]]
    for part in rest:
        if part[:4] == b"ANMF":
            part = webp_chunk(b"ANMF", part[8:] + metadata)
        chunks += [metadata, part]
    return webp_file([*chunks, metadata]) + MARK


def _tagged_gif(clean: bytes) -> bytes:
    header, *rest = gif_parts(clean)
    metadata = b"".join(
        [
            gif_extension(0xFE, MARK, MARK),
            # As Adobe writes it: not in blocks, so this is what ends it.
            b"!\xff\x0bXMP DataXMP" + _XMP + b"\1" + bytes(range(255, -1, -1)) + b"\0",
            gif_extension(0xFF, b"ICCRGBG1012", MARK),
            gif_extension(0x01, bytes(12), MARK),  # text to draw over the picture
            gif_extension(0x42, MARK),  # a kind nobody knows
        ]
    )
    return header + b"".join(metadata + part for part in rest) + MARK


def _frames(mode: str) -> list[Image.Image]:
    """A disc on its way over a background, which is see-through in RGBA."""
    opaque = mode != "RGBA"
    frames = []
    for n, color in enumerate([(200, 30, 30), (30, 200, 30), (30, 30, 200)]):
        frame = Image.new("RGBA", (30, 20), (240, 200, 90, 255 if opaque else 0))
        box = (2 + 7 * n, 3, 14 + 7 * n, 15)
        ImageDraw.Draw(frame).ellipse(box, fill=(*color, 255 if opaque else 128 + 60 * n))
        frames.append(frame.convert("RGB").convert(mode) if opaque else frame)
    return frames


def _case(fmt: str, mode: str, extra: bytes = b"", **options) -> Case:
    """`extra`: PNG chunks to put right behind the first."""
    first, *others = _frames(mode)
    buf = io.BytesIO()
    options = {"duration": DURATIONS, "loop": 3, **options}
    first.save(buf, format=fmt, save_all=True, append_images=others, **options)
    clean = buf.getvalue()
    if extra:
        signature, header, *rest = png_parts(clean)
        clean = b"".join([signature, header, extra, *rest])
    tag = {"PNG": _tagged_png, "WEBP": _tagged_webp, "GIF": _tagged_gif}[fmt]
    return Case(f"image/{fmt.lower()}", clean, tag(clean))


_P3 = icc_profiles.display_p3()
_COLORS = {
    b"gAMA": struct.pack(">I", 45455),
    b"cHRM": struct.pack(">8I", 31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000),
    b"sRGB": b"\0",
    b"sBIT": bytes([8, 8, 8]),
    b"cICP": bytes([1, 13, 0, 1]),
    b"mDCV": struct.pack(">8H2I", *range(1, 9), 10_000_000, 1),
    b"cLLI": struct.pack(">2I", 10_000_000, 1_000_000),
    b"bKGD": struct.pack(">3H", 240, 200, 90),
}

CASES = {
    "PNG": _case("PNG", "RGB", dpi=(144, 144)),
    "PNG with a profile": _case("PNG", "RGB", icc_profile=_P3),
    "PNG with its colors described": _case(
        "PNG", "RGB", b"".join(png_chunk(kind, content) for kind, content in _COLORS.items())
    ),
    "PNG, a see-through color": _case("PNG", "RGB", transparency=(240, 200, 90)),
    "PNG, 8-bit": _case("PNG", "P", transparency=bytes(range(256))),
    "PNG, RGBA": _case("PNG", "RGBA", disposal=1, blend=0),
    "PNG, another picture first": _case("PNG", "RGBA", default_image=True),
    "WebP": _case("WEBP", "RGB"),
    "WebP with a profile": _case("WEBP", "RGB", lossless=True, icc_profile=_P3),
    "WebP, lossy RGBA": _case("WEBP", "RGBA"),
    "WebP, lossless RGBA": _case("WEBP", "RGBA", lossless=True, background=(1, 2, 3, 4)),
    "GIF": _case("GIF", "RGB"),
    "GIF, RGBA": _case("GIF", "RGBA", disposal=2),
}


def _broken_gifs() -> dict[str, tuple[bytes, int]]:
    """Files with their number of whole frames."""
    parts = gif_parts(CASES["GIF"].clean)
    ends = [len(b"".join(parts[:n])) for n in range(len(parts) + 1)]
    first, second, third = (n for n, part in enumerate(parts) if part[:1] == b",")
    whole = b"".join(parts)
    return {
        "cut off in its last frame": (whole[: ends[third + 1] - 30], 2),
        "cut off between two frames": (whole[: ends[second + 1]], 2),
        "cut off after the timing of a frame": (whole[: ends[third]], 2),
        "cut off where its second frame starts": (whole[: ends[second] + 5], 1),
        "zeros from the middle of its last frame on": (
            whole[: ends[third + 1] - 30] + bytes(31),
            2,
        ),
        # Right after the code size, where the length of its first block is.
        "a zero in its last frame": (
            whole[: ends[third] + 23] + b"\0" + whole[ends[third] + 24 :],
            2,
        ),
        "junk before the first frame": (
            whole[: ends[first - 1]] + b"junk" + whole[ends[first - 1] :],
            3,
        ),
        "junk after the second frame": (
            whole[: ends[second + 1]] + b"junk" + whole[ends[second + 1] :],
            2,
        ),
        "cut off in its first frame": (whole[: ends[first + 1] - 30], 0),
    }


BROKEN_GIFS = _broken_gifs()
