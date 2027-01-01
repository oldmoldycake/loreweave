import time
import tracemalloc

import pytest
from PIL import Image

from app.services.animations import strip_metadata
from tests import animations
from tests.animations import CASES, MARK, gif_extension, gif_parts, png_chunk, webp_chunk, webp_file

_PNG, _WEBP, _GIF = (CASES[name].clean for name in ("PNG", "WebP, lossy RGBA", "GIF"))


@pytest.mark.parametrize("name", CASES)
def test_only_the_metadata_goes(name) -> None:
    content_type, clean, tagged = CASES[name]
    assert MARK in tagged  # sanity
    assert strip_metadata(tagged, content_type) == clean
    assert strip_metadata(clean, content_type) == clean


def test_a_gif_has_palettes_for_single_frames_too() -> None:
    """In the cases above, that is."""
    images = [part for part in gif_parts(CASES["GIF, RGBA"].clean) if part[:1] == b","]
    assert any(image[9] & 128 for image in images)


@pytest.mark.parametrize(
    "data",
    [
        _GIF[:-1],
        _GIF[:-1] + b"\0\0;",
        b"\0".join(gif_parts(_GIF)),
    ],
    ids=["no end", "zeros before the end", "a zero after every part"],
)
def test_a_gif_that_an_encoder_got_slightly_wrong(data) -> None:
    assert animations.shown(data) == animations.shown(_GIF)  # sanity
    assert strip_metadata(data, "image/gif") == _GIF


@pytest.mark.parametrize("name", [name for name in CASES if "GIF" not in name])
def test_a_png_or_webp_cut_off_anywhere_is_refused(name) -> None:
    content_type, clean, _ = CASES[name]
    end_mark = 5 if content_type == "image/png" else 1  # its checksum may be cut
    for end in range(len(clean) - end_mark + 1):
        with pytest.raises(ValueError):
            strip_metadata(clean[:end], content_type)


@pytest.mark.parametrize("tagged", [False, True], ids=["clean", "with metadata"])
@pytest.mark.parametrize("name", ["GIF", "GIF, RGBA"])
def test_a_gif_cut_off_anywhere_keeps_its_whole_frames(name, tagged) -> None:
    clean = CASES[name].clean
    data = CASES[name].tagged if tagged else clean
    frames = animations.shown(clean)[3]
    # By how many frames are whole: all that is kept of the file
    kept, parts = [], gif_parts(clean)
    for n, part in enumerate(parts):
        if part[:1] == b",":
            kept.append(b"".join(parts[: n + 1]) + b";")
            assert animations.shown(kept[-1])[3] == frames[: len(kept)]
    picture_ends, at = [], 0
    for part in gif_parts(data):
        at += len(part)
        if part[:1] == b",":
            picture_ends.append(at)
    assert len(picture_ends) == len(kept) == 3  # sanity

    for end in range(len(data)):
        whole = sum(picture_end <= end for picture_end in picture_ends)
        if whole:
            assert strip_metadata(data[:end], "image/gif") == kept[whole - 1], end
        else:
            with pytest.raises(ValueError):
                strip_metadata(data[:end], "image/gif")


@pytest.mark.parametrize("name", ["GIF", "GIF, RGBA"])
def test_a_gif_with_zeros_from_anywhere_on_keeps_the_frames_that_decode(name) -> None:
    """What's left of a download that broke off, if it took its space at once."""
    clean = CASES[name].clean
    frames = animations.shown(clean)[3]
    at, picture_ends = 0, []
    for part in gif_parts(clean):
        at += len(part)
        if part[:1] == b",":
            picture_ends.append(at)
    for end in range(len(clean)):
        try:
            kept = strip_metadata(clean[:end] + bytes(len(clean) - end), "image/gif")
        except ValueError:
            shown = []
        else:
            shown = animations.shown(kept)[3]
        # One more if all that's missing of it is the end of its data
        assert len(shown) >= sum(picture_end <= end for picture_end in picture_ends), end
        assert shown == frames[: len(shown)], end


@pytest.mark.filterwarnings("ignore::PIL.Image.DecompressionBombWarning")
def test_a_gif_cut_off_after_a_frame_over_the_pixel_limit_ends_before_it(monkeypatch) -> None:
    """That frame would have to be decoded."""
    *start, _, picture, end = gif_parts(_GIF)
    huge = picture[:5] + b"\xff" * 4 + picture[9:]
    assert strip_metadata(_GIF[: -1 - len(picture)] + huge, "image/gif") == b"".join(start) + end
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 30 * 20 - 1)
    assert strip_metadata(_GIF[:-1], "image/gif") == b"".join(start) + end


def test_a_gif_with_its_end_stays_as_it_is_even_if_pixels_are_missing() -> None:
    *start, picture, end = gif_parts(_GIF)
    assert picture[9] == 0x81  # sanity: a palette of 12 bytes
    data = b"".join(start) + picture[:23] + b"\5" + picture[24:29] + b"\0" + end
    with pytest.raises(OSError, match="truncated"):
        animations.shown(data)
    assert strip_metadata(data, "image/gif") == data


def test_loops_after_the_last_frame_stay_and_timing_goes() -> None:
    header, loops, timing, *rest, end = gif_parts(_GIF)
    assert (loops[1], timing[1]) == (0xFF, 0xF9)  # sanity
    pictures = header + timing + b"".join(rest)
    for after in (timing + loops, loops + timing, timing + loops + timing):
        for data in (pictures + after + end, pictures + after, pictures + after + b"!\xf9\4"):
            assert strip_metadata(data, "image/gif") == pictures + loops + end


def _png_lengths() -> list[int]:
    """Where the lengths are, but for the end's, which nobody needs."""
    parts = animations.png_parts(_PNG)[:-1]
    return [len(b"".join(parts[:n])) for n in range(1, len(parts))]


def _webp_lengths() -> list[int]:
    found, at = [4], 12  # the first is the whole file's
    for part in animations.webp_parts(_WEBP)[1:]:
        found.append(at + 4)
        if part[:4] == b"ANMF":
            inner = animations.webp_parts(part, 24)
            found += [at + 4 + len(b"".join(inner[:n])) for n in range(1, len(inner))]
        at += len(part)
    return found


_LENGTHS = [("image/png", _PNG, at, "big") for at in _png_lengths()]
_LENGTHS += [("image/webp", _WEBP, at, "little") for at in _webp_lengths()]


def _with_length(data: bytes, at: int, length: int, order: str) -> bytes:
    return data[:at] + length.to_bytes(4, order) + data[at + 4 :]


@pytest.mark.parametrize(("content_type", "data", "at", "order"), _LENGTHS)
def test_a_length_past_the_end_is_refused(content_type, data, at, order) -> None:
    for length in (len(data) - at, 2**31 - 1, 2**31, 2**32 - 1):
        with pytest.raises(ValueError):
            strip_metadata(_with_length(data, at, length, order), content_type)


@pytest.mark.parametrize(("content_type", "data", "at", "order"), _LENGTHS)
def test_any_other_wrong_length_ends_too(content_type, data, at, order) -> None:
    """Most of them in a refusal. Nothing is made up or copied twice."""
    for length in range(len(data) - at):
        damaged = _with_length(data, at, length, order)
        try:
            clean = strip_metadata(damaged, content_type)
        except ValueError:
            continue
        assert len(clean) <= len(data)
        assert strip_metadata(clean, content_type) == clean


def test_a_webp_without_room_for_its_flags_is_refused() -> None:
    _, _, *rest = animations.webp_parts(_WEBP)
    with pytest.raises(ValueError):
        strip_metadata(webp_file([webp_chunk(b"VP8X", b""), *rest]), "image/webp")


def test_a_frame_whose_length_takes_in_the_next_one_is_refused() -> None:
    """Rather than stored without that next one."""
    *others, frame, last = animations.webp_parts(_WEBP)
    frame = _with_length(frame, 4, len(frame) - 8 + len(last), "little")
    with pytest.raises(ValueError):
        strip_metadata(b"".join([*others, frame, last]), "image/webp")


def test_a_gif_keeps_its_loops_under_their_other_name() -> None:
    data = _GIF.replace(b"NETSCAPE2.0", b"ANIMEXTS1.0")
    assert data != _GIF  # sanity
    assert strip_metadata(data, "image/gif") == data


def test_gif_extensions_without_content_go_too() -> None:
    """Pillow would take the length of the next part for one of theirs."""
    header, *rest = gif_parts(_GIF)
    empty = gif_extension(0xF9) + gif_extension(0xFF, b"NETSCAPE2.0")
    data = header + b"".join(empty + part for part in rest)
    assert strip_metadata(data, "image/gif") == _GIF


def test_a_webp_frame_without_a_picture_goes() -> None:
    """Decoders skip it, but one at the end must have something in it."""
    *chunks, last = animations.webp_parts(_WEBP)[1:]
    empty = webp_chunk(b"ANMF", last[8:24] + webp_chunk(b"SPYC", MARK))
    data = webp_file([*chunks, last, empty])
    clean = strip_metadata(data, "image/webp")
    assert clean == _WEBP
    assert animations.shown(clean) == animations.shown(data)


def _many_parts(name: str) -> tuple[str, bytes, bytes]:
    """(content type, a file with 200,000 parts as small as they get, what's
    kept of it)"""
    many = 200_000
    if name.startswith("PNG"):
        first, *rest = animations.png_parts(_PNG)
        kind = b"tEXt" if name.endswith("dropped") else b"fdAT"
        data = first + png_chunk(kind, b"") * many + b"".join(rest)
        return "image/png", data, _PNG if kind == b"tEXt" else data
    if name.startswith("WebP"):
        _, *chunks, last = animations.webp_parts(_WEBP)
        kind = b"SPYC" if name.endswith("dropped") else b"ALPH"
        parts = webp_chunk(kind, b"") * many
        if "frame" in name:
            data = webp_file([*chunks, webp_chunk(b"ANMF", last[8:] + parts)])
        else:
            data = webp_file([*chunks, parts, last])
        return "image/webp", data, _WEBP if kind == b"SPYC" else data
    first, *rest = gif_parts(_GIF)
    parts = {
        "GIF, dropped": gif_extension(0xFE) * many,
        "GIF, kept": gif_extension(0xF9, bytes(4)) * many,
        "GIF, one long comment": gif_extension(0xFE, *[b"a"] * many),
        "GIF, zeros": bytes(many),
        "GIF, timing at the end": b"",
    }[name]
    data = first + parts + b"".join(rest)
    if name == "GIF, timing at the end":
        data = data[:-1] + gif_extension(0xF9, bytes(4)) * many
    return "image/gif", data, data if name.endswith("kept") else _GIF


@pytest.mark.parametrize(
    "name",
    [
        "PNG, dropped",
        "PNG, kept",
        "WebP, dropped",
        "WebP, kept",
        "WebP, in a frame, dropped",
        "WebP, in a frame, kept",
        "GIF, dropped",
        "GIF, kept",
        "GIF, one long comment",
        "GIF, zeros",
        "GIF, timing at the end",
    ],
)
def test_many_tiny_parts_take_time_and_memory_as_the_size_of_the_file(name) -> None:
    content_type, data, kept = _many_parts(name)

    started = time.monotonic()
    clean = strip_metadata(data, content_type)
    assert time.monotonic() - started < 5
    assert clean == kept

    del clean
    tracemalloc.start()
    try:
        strip_metadata(data, content_type)
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    assert peak < 3 * len(data) + 100_000
