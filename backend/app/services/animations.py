"""Takes the metadata out of animated images: where and when they were made, by
whom and with what, comments, and anything that follows the end of the image.

Encoding an animation again would cost it quality, or all frames but the first.
So the parts of the file that show the picture, colour profiles included, are
copied as they are, and every other part is left out, known or not.

The files are anyone's. They are gone through from part to part, a GIF at most
twice. Where a length says more than there is, a GIF ends, and a PNG or WebP
raises."""

import io
import re
from collections.abc import Iterator

from PIL import Image

_PNG_KEPT = {
    *(b"IHDR", b"PLTE", b"IDAT"),
    *(b"acTL", b"fcTL", b"fdAT"),
    *(b"tRNS", b"bKGD", b"pHYs"),
    *(b"cHRM", b"gAMA", b"iCCP", b"sBIT", b"sRGB", b"cICP", b"mDCV", b"cLLI"),
}
_PNG_END = b"\0\0\0\0IEND\xaeB`\x82"

_WEBP_PICTURE = {b"ALPH", b"VP8 ", b"VP8L"}
_WEBP_CONTAINER = {b"VP8X", b"ICCP", b"ANIM", b"ANMF"}
_WEBP_HAS_EXIF, _WEBP_HAS_XMP = 0x08, 0x04

_GIF_EXTENSION, _GIF_IMAGE = b"!,"
_GIF_END = b";"
_GIF_TIMING = 0xF9  # and transparency
_GIF_APPLICATION = 0xFF
_GIF_LOOPS = {b"\x0bNETSCAPE2.0", b"\x0bANIMEXTS1.0"}
_ZEROS = re.compile(rb"\0*")
_NO_PART = re.compile(rb"[^!,;]*")


def strip_metadata(data: bytes, content_type: str) -> bytes:
    """An animated PNG, WebP or GIF without its metadata; the same bytes if it
    has none. Pictures are copied as they are: a damaged one can have a comment
    inside it, and that stays. A GIF that can't be followed to its end, because
    it is cut off or damaged, keeps the whole frames before that. Raises
    ValueError if there are none, or if it's a PNG or WebP."""
    strip = {"image/png": _strip_png, "image/webp": _strip_webp, "image/gif": _strip_gif}
    try:
        return strip[content_type](data)
    except IndexError:
        raise ValueError("The file ends in the middle of a part") from None


def _strip_png(data: bytes) -> bytes:
    view, out = memoryview(data), io.BytesIO()
    out.write(view[:8])
    at = 8
    while (kind := data[at + 4 : at + 8]) != b"IEND":
        end = at + 12 + int.from_bytes(data[at : at + 4])  # with length, kind and checksum
        if end > len(data):
            raise ValueError("A chunk is longer than the file")
        if kind in _PNG_KEPT:
            out.write(view[at:end])
        at = end
    out.write(_PNG_END)  # not copied, as Pillow takes it for the end by its kind alone
    return out.getvalue()


def _webp_chunks(data: bytes, at: int, end: int) -> Iterator[tuple[bytes, int, int]]:
    """(kind, start, end) of each chunk between `at` and `end`."""
    while at != end:
        size = int.from_bytes(data[at + 4 : at + 8], "little")
        start, at = at, at + 8 + size + size % 2
        if at > end:
            raise ValueError("A chunk is longer than what it's in")
        yield data[start : start + 4], start, at


def _strip_webp(data: bytes) -> bytes:
    view, out = memoryview(data), io.BytesIO()
    end = 8 + int.from_bytes(data[4:8], "little")
    if end > len(data):
        raise ValueError("The file is shorter than it says")
    out.write(view[:12])
    for kind, start, stop in _webp_chunks(data, 12, end):
        if kind == b"ANMF":
            _write_webp_frame(out, data, start, stop)
        elif kind == b"VP8X":
            if stop - start < 18:
                raise ValueError("The header is too short")
            flags = data[start + 8] & ~(_WEBP_HAS_EXIF | _WEBP_HAS_XMP)
            out.write(view[start : start + 8])
            out.write(bytes([flags]))
            out.write(view[start + 9 : stop])
        elif kind in _WEBP_CONTAINER or kind in _WEBP_PICTURE:
            out.write(view[start:stop])
    size = out.tell() - 8
    out.seek(4)
    out.write(size.to_bytes(4, "little"))
    return out.getvalue()


def _write_webp_frame(out: io.BytesIO, data: bytes, start: int, stop: int) -> None:
    """A frame has a header, then chunks of its own. One without a picture is
    left out, as decoders do: at the end of a file, its header alone would be an
    error."""
    view, frame_at = memoryview(data), out.tell()
    out.write(view[start : start + 24])
    dropped = False
    for kind, chunk_start, chunk_stop in _webp_chunks(data, start + 24, stop):
        if kind in _WEBP_CONTAINER:
            raise ValueError("A frame takes in what comes after it")
        if kind in _WEBP_PICTURE:
            out.write(view[chunk_start:chunk_stop])
        else:
            dropped = True
    if out.tell() == frame_at + 24:
        out.seek(frame_at)
        out.truncate()
    elif dropped:
        size = out.tell() - frame_at - 8
        out.seek(frame_at + 4)
        out.write(size.to_bytes(4, "little"))
        out.seek(0, io.SEEK_END)


def _palette_size(flags: int) -> int:
    return 3 << (flags & 7) + 1 if flags & 0x80 else 0


def _after_blocks(data: bytes, at: int) -> int:
    """Past the blocks that start at `at`: each is a length and that many bytes,
    and the last is empty."""
    while size := data[at]:
        at += 1 + size
    return at + 1


def _is_whole(gif: bytes) -> bool:
    """Whether the only picture in it has all of its pixels."""
    try:
        with Image.open(io.BytesIO(gif), formats=("GIF",)) as img:
            if img.width * img.height > (Image.MAX_IMAGE_PIXELS or 0):
                return False
            img.load()
    except Exception:  # what Pillow raises for damage varies
        return False
    return True


def _strip_gif(data: bytes) -> bytes:
    """Frames build on those before them, so what comes before damage can still
    be shown."""
    clean, picture, has_end = _walk_gif(data)
    if not has_end:
        # Damage inside a picture can look like its end: a zero is one.
        header = data[: 13 + _palette_size(data[10])]
        if not _is_whole(header + data[picture] + _GIF_END):
            # The one before it was followed by a part, as it should be.
            clean, _, _ = _walk_gif(data[: picture.start])
    return clean


def _walk_gif(data: bytes) -> tuple[bytes, slice, bool]:
    """The parts to keep up to the last picture that seems whole, where that is
    in `data`, and whether the file has its end mark."""
    view, out = memoryview(data), io.BytesIO()
    at = 13 + _palette_size(data[10])
    out.write(view[:at])
    picture = None
    pictures_end = 0  # in `out`
    loops = bytearray()  # those after the last picture
    has_end = False
    try:
        while True:
            # Some encoders end a part twice, which leaves a zero. And what is
            # damaged before the first picture needn't keep it from being shown.
            start = at = (_ZEROS if picture else _NO_PART).match(data, at).end()
            if data[start] == _GIF_IMAGE:
                # position, size and flags; palette; code size
                at = _after_blocks(data, start + 10 + _palette_size(data[start + 9]) + 1)
                out.write(view[start:at])
                picture, pictures_end = slice(start, at), out.tell()
                loops.clear()
            elif data[start] == _GIF_EXTENSION:
                at = _after_blocks(data, start + 2)
                # Pillow misreads what comes after empty ones, and fails at timing that
                # isn't one block of 4 bytes.
                if data[start + 1] == _GIF_TIMING and data[start + 2] == 4 and at == start + 8:
                    out.write(view[start:at])
                elif (
                    data[start + 1] == _GIF_APPLICATION
                    and data[start + 2 : start + 14] in _GIF_LOOPS
                    and data[start + 14] > 0
                ):
                    out.write(view[start:at])
                    loops += view[start:at]
            else:
                has_end = data[start] == _GIF_END[0]
                break  # or damage
    except IndexError:
        pass  # cut off
    if not picture:
        raise ValueError("There is no whole picture")
    # Timing is for the picture after it, and here there is none.
    out.seek(pictures_end)
    out.truncate()
    out.write(loops)
    out.write(_GIF_END)
    return out.getvalue(), picture, has_end
