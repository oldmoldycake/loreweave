import asyncio
import io
import os
import subprocess
import sys
import threading
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
import pytest
from asgi_lifespan import LifespanManager
from botocore.exceptions import ClientError
from PIL import Image, UnidentifiedImageError, features
from PIL.PngImagePlugin import PngInfo
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app import worker
from app.core.config import Settings, get_settings
from app.main import create_app
from app.models import Media
from app.services import media as media_svc
from app.services import storage
from app.services.animations import strip_metadata
from app.services.jobs import get_enqueuer
from app.services.world_maps import image_dimensions
from tests import animations, icc_profiles, see_through
from tests.conftest import BOB_USER, CSRF_HEADER, app_client, rows_held


def _png(size=(64, 64), color=(200, 30, 30)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return buf.getvalue()


def _jpeg_with_exif() -> bytes:
    buf = io.BytesIO()
    exif = Image.Exif()
    exif[271] = "SpyCam Industries"  # tag 271 = Make
    Image.new("RGB", (64, 64), (10, 120, 200)).save(buf, format="JPEG", exif=exif)
    return buf.getvalue()


def _animated_gif() -> bytes:
    buf = io.BytesIO()
    frames = [Image.new("P", (32, 32), i) for i in (0, 128)]
    # A fresh "P" image has no palette, so index 0 and index 128 both render
    # as black — Pillow's GIF encoder then treats the two frames as
    # pixel-identical and collapses them into a single-frame (non-animated)
    # GIF. Assign a palette that makes the two indices genuinely different
    # colors so the frames actually differ and `is_animated` is True.
    palette = [0, 0, 0] * 256
    palette[128 * 3 : 128 * 3 + 3] = [255, 255, 255]
    for frame in frames:
        frame.putpalette(palette)
    frames[0].save(
        buf,
        format="GIF",
        save_all=True,
        append_images=frames[1:],
        duration=100,
        loop=0,
    )
    return buf.getvalue()


@pytest.fixture
async def media_env(jobs_recording_client):
    """(client, recorded_jobs, world, entity) — enqueue records, no Redis."""
    client, jobs = jobs_recording_client
    resp = await client.post(
        "/api/auth/register",
        json={
            "email": "ana@example.com",
            "password": "correct horse battery",
            "display_name": "Ana",
        },
    )
    assert resp.status_code == 201
    world = (await client.post("/api/worlds", json={"name": "Aria"})).json()
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    entity = (
        await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": "Frodo"},
        )
    ).json()
    return client, jobs, world, entity


async def _upload(
    client: httpx.AsyncClient,
    world_id: str,
    entity_id: str,
    *,
    data: bytes | None = None,
    content_type: str = "image/png",
    role: str | None = None,
    filename: str = "art.png",
) -> httpx.Response:
    return await client.post(
        f"/api/worlds/{world_id}/entities/{entity_id}/media",
        files={"file": (filename, data if data is not None else _png(), content_type)},
        data={"media_role": role} if role else {},
    )


async def test_upload_creates_pending_media_and_enqueues(media_env) -> None:
    client, jobs, world, entity = media_env
    resp = await _upload(client, world["id"], entity["id"])
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["media_role"] == "gallery"  # default
    assert body["thumb_status"] == "pending"
    assert body["content_type"] == "image/png"
    assert body["filename"] == "art.png"
    assert body["size_bytes"] > 0
    assert "object_key" not in body  # internal, never exposed
    assert jobs == [("generate_thumbnail", body["id"])]


async def test_spoofed_content_type_rejected(media_env) -> None:
    client, _, world, entity = media_env
    # PNG magic bytes, image/jpeg header: two-factor check must catch it.
    resp = await _upload(
        client,
        world["id"],
        entity["id"],
        data=_png(),
        content_type="image/jpeg",
        filename="totally-a.jpg",
    )
    assert resp.status_code == 422
    resp = await _upload(
        client,
        world["id"],
        entity["id"],
        data=b"#!/bin/sh\nrm -rf /\n",
    )
    assert resp.status_code == 422  # not an image at all


async def test_disallowed_type_415(media_env) -> None:
    client, _, world, entity = media_env
    resp = await _upload(
        client,
        world["id"],
        entity["id"],
        data=b"<svg xmlns='http://www.w3.org/2000/svg'/>",
        content_type="image/svg+xml",
        filename="evil.svg",
    )
    assert resp.status_code == 415  # SVG can carry scripts; never accepted


async def test_size_cap_413(database_engine) -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(media_max_bytes=1024)
    async with app_client(headers=CSRF_HEADER, app=app) as client:
        resp = await client.post(
            "/api/auth/register",
            json={
                "email": "cap@example.com",
                "password": "a fine passphrase",
                "display_name": "Cap",
            },
        )
        assert resp.status_code == 201
        world = (await client.post("/api/worlds", json={"name": "W"})).json()
        types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
        person = next(t["id"] for t in types if t["key"] == "person")
        entity = (
            await client.post(
                f"/api/worlds/{world['id']}/entities",
                json={"entity_type_id": person, "name": "Frodo"},
            )
        ).json()
        resp = await _upload(client, world["id"], entity["id"], data=_png(size=(600, 600)))
    assert resp.status_code == 413  # rejected BEFORE any storage write


async def test_dimension_cap_422(database_engine) -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(map_max_px=64)
    async with app_client(headers=CSRF_HEADER, app=app) as client:
        resp = await client.post(
            "/api/auth/register",
            json={
                "email": "dim@example.com",
                "password": "a fine passphrase",
                "display_name": "Dim",
            },
        )
        assert resp.status_code == 201
        world = (await client.post("/api/worlds", json={"name": "W"})).json()
        types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
        person = next(t["id"] for t in types if t["key"] == "person")
        entity = (
            await client.post(
                f"/api/worlds/{world['id']}/entities",
                json={"entity_type_id": person, "name": "Frodo"},
            )
        ).json()
        # A tiny, highly-compressible PNG can still claim a huge canvas — the
        # byte cap alone wouldn't catch this; the per-side dimension guard
        # (shared with maps via settings.map_max_px, enforced inside
        # sanitize_image) must.
        resp = await _upload(client, world["id"], entity["id"], data=_png(size=(128, 8)))
    assert resp.status_code == 422


def test_sanitize_image_rejects_oversized_total_pixels():
    """max_px is per-side and does not bound total pixels: 16384x16384 sits
    inside a 16384 per-side cap at 268 MP, decodes to ~574 MiB, and exceeds
    what the worker can open."""
    side = 16384
    buf = io.BytesIO()
    Image.new("L", (side, side)).save(buf, format="PNG")  # ~260 KB, 268 MP

    with pytest.raises(ValueError, match="total"):
        media_svc.sanitize_image(buf.getvalue(), "image/png", max_px=side)


@pytest.mark.parametrize("fmt", ["TIFF", "BMP", "ICO", "PPM", "JPEG2000", "TGA"])
def test_formats_we_do_not_accept_never_reach_their_parser(fmt, monkeypatch):
    """Rejecting a TIFF after opening it is too late: a malicious file does its
    damage in the parser. Covers every place that opens uploaded bytes."""
    buf = io.BytesIO()
    Image.new("RGB", (64, 64)).save(buf, format=fmt)
    data = buf.getvalue()
    factory, accept = Image.OPEN[fmt]
    opened = []
    monkeypatch.setitem(
        Image.OPEN, fmt, (lambda *args: opened.append(fmt) or factory(*args), accept)
    )
    assert Image.open(io.BytesIO(data)).format == fmt
    assert opened.pop() == fmt  # sanity: an unrestricted open is noticed

    with pytest.raises(ValueError, match="not a valid image"):
        media_svc.sanitize_image(data, "image/png", max_px=1000)
    for open_stored in (
        image_dimensions,
        worker._render_thumbnail,
        lambda data: worker._render_map_rendition(data, 32),
    ):
        with pytest.raises(UnidentifiedImageError):
            open_stored(data)
    assert opened == []


def test_multi_picture_jpeg_keeps_only_the_photo():
    """Phones append extra pictures (depth map, preview) to a JPEG. Pillow calls
    that format MPO and the file "animated", so it was rejected; treating it
    like other animations would instead serve it with its metadata intact."""
    exif = Image.Exif()
    exif[271] = "SpyCam Industries"  # Make
    exif[274] = 6  # Orientation: rotate 90
    photo, extra = Image.new("RGB", (64, 32), (200, 30, 30)), Image.new("RGB", (64, 32))
    buf = io.BytesIO()
    photo.save(buf, format="MPO", save_all=True, append_images=[extra], exif=exif)
    assert Image.open(io.BytesIO(buf.getvalue())).format == "MPO"  # sanity

    clean = media_svc.sanitize_image(buf.getvalue(), "image/jpeg", max_px=1000)

    assert b"SpyCam" not in clean
    img = Image.open(io.BytesIO(clean))
    assert (img.format, img.size, len(img.getexif())) == ("JPEG", (32, 64), 0)
    red, green, _ = img.getpixel((16, 32))
    assert red > 150 > green  # the photo, not the black extra picture


@pytest.mark.parametrize(
    ("fmt", "mode"),
    [
        *[("JPEG", mode) for mode in ("RGB", "L", "CMYK")],
        *[("PNG", mode) for mode in ("RGB", "RGBA", "P", "LA", "1")],
        *[("WEBP", mode) for mode in ("RGB", "RGBA")],
        *[("GIF", mode) for mode in ("P", "L")],
    ],
)
def test_cleaned_image_is_not_cleaned_again(fmt, mode) -> None:
    """Each re-encoding of a JPEG or WebP costs quality, and makes most larger."""
    buf = io.BytesIO()
    Image.effect_noise((80, 60), 60).convert(mode).save(buf, format=fmt)
    content_type = f"image/{fmt.lower()}"
    clean = media_svc.sanitize_image(buf.getvalue(), content_type, max_px=1000)
    assert media_svc.check_stored_image(clean, max_px=1000) == (clean, content_type)


@pytest.mark.parametrize("name", see_through.CASES)
def test_cleaned_image_keeps_its_transparency(name) -> None:
    case = see_through.CASES[name]
    clean = media_svc.sanitize_image(case.data, case.content_type, max_px=1000)

    img = Image.open(io.BytesIO(clean))
    assert set(img.info) <= {
        "transparency",
        "background",
        "version",
        "loop",
        "duration",
        "timestamp",
        "jfif",
        "jfif_version",
        "jfif_unit",
        "jfif_density",
    }
    assert not img.getexif()
    assert see_through.alpha(img) == case.alpha
    assert media_svc.check_stored_image(clean, max_px=1000) == (clean, case.content_type)


def _saved(mode: str, color, fmt: str, **options) -> bytes:
    buf = io.BytesIO()
    Image.new(mode, (16, 16), color).save(buf, format=fmt, **options)
    return buf.getvalue()


def _cleaned(data: bytes, fmt: str) -> Image.Image:
    clean = media_svc.sanitize_image(data, f"image/{fmt.lower()}", max_px=1000)
    img = Image.open(io.BytesIO(clean))
    img.load()
    assert "icc_profile" not in img.info
    return img


def _near(color, expected) -> bool:
    return all(abs(a - b) <= 3 for a, b in zip(color, expected, strict=True))


# An sRGB red, as its numbers read in Display P3.
_P3_RED = (234, 51, 35)


@pytest.mark.parametrize(
    ("fmt", "mode", "color"),
    [
        ("JPEG", "RGB", _P3_RED),
        ("PNG", "RGB", _P3_RED),
        ("PNG", "RGBA", (*_P3_RED, 128)),
        ("PNG", "P", _P3_RED),
        ("WEBP", "RGB", _P3_RED),
        ("WEBP", "RGBA", (*_P3_RED, 128)),
    ],
)
def test_colors_are_converted_to_srgb(fmt, mode, color) -> None:
    buf = io.BytesIO()
    # An adaptive palette holds the colour itself, not the nearest web colour.
    img = Image.new("RGBA" if mode == "RGBA" else "RGB", (16, 16), color)
    if mode == "P":
        img = img.convert("P", palette=Image.Palette.ADAPTIVE)
    img.save(buf, format=fmt, icc_profile=icc_profiles.display_p3())

    out = _cleaned(buf.getvalue(), fmt)

    assert _near(out.convert("RGB").getpixel((8, 8)), (255, 0, 0))
    if mode == "RGBA":
        assert out.getpixel((8, 8))[3] == 128


@pytest.mark.parametrize(
    ("fmt", "mode", "color", "profile", "expected"),
    [
        ("JPEG", "L", 128, icc_profiles.linear_gray(), (188, 188, 188)),
        ("PNG", "L", 128, icc_profiles.linear_gray(), (188, 188, 188)),
        ("PNG", "LA", (128, 90), icc_profiles.linear_gray(), (188, 188, 188)),
    ],
)
def test_gray_is_read_through_its_profile(fmt, mode, color, profile, expected) -> None:
    out = _cleaned(_saved(mode, color, fmt, icc_profile=profile), fmt)

    assert _near(out.convert("RGB").getpixel((8, 8)), expected)
    assert out.mode == mode
    if mode == "LA":
        assert out.getpixel((8, 8))[1] == 90


def _colored_noise() -> Image.Image:
    """A conversion changes it. It leaves gray noise mostly alone."""
    return Image.merge("RGB", [Image.effect_noise((80, 60), 60) for _ in range(3)])


def _assert_stored_unconverted(image: Image.Image, fmt: str, profile: bytes) -> None:
    content_type = f"image/{fmt.lower()}"
    plain, tagged = io.BytesIO(), io.BytesIO()
    image.save(plain, format=fmt)
    # Attaching a profile doesn't change how the pixels are encoded.
    image.save(tagged, format=fmt, icc_profile=profile)

    assert media_svc.sanitize_image(
        tagged.getvalue(), content_type, max_px=1000
    ) == media_svc.sanitize_image(plain.getvalue(), content_type, max_px=1000)


_P3 = icc_profiles.display_p3()
_REFUSED = {
    "junk": b"not a profile",
    "cut off": _P3[:200],
    "over 1 MB": icc_profiles.with_tag(_P3, b"junk", bytes(1024 * 1024)),
    "gray": icc_profiles.linear_gray(),
    "cmyk": icc_profiles.cmyk(),
    "color space": icc_profiles.with_color_space(_P3, b"Lab "),
    "tag count": _P3[:128] + b"\xff\xff\xff\xff" + _P3[132:],
    **{
        f"no {tag}": icc_profiles.renamed_tag(_P3, tag.encode(), b"junk")
        for tag in ("rXYZ", "gXYZ", "bXYZ", "rTRC", "gTRC", "bTRC")
    },
    **{
        tag: icc_profiles.with_tag(_P3, tag.encode(), icc_profiles.stages(1))
        for tag in ("A2B0", "A2B1", "A2B2", "B2A0", "D2B0", "D2B3", "B2D0")
    },
    "sRGB": icc_profiles.srgb(),
    "black": icc_profiles.zeroed_colorants(),
}


@pytest.mark.parametrize("profile", _REFUSED.values(), ids=_REFUSED)
@pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP"])
def test_pixels_are_left_alone_without_a_conversion_to_make(fmt, profile) -> None:
    if fmt == "PNG" and len(profile) > 1024 * 1024:
        pytest.skip("Pillow doesn't open a PNG with a profile that long")
    _assert_stored_unconverted(_colored_noise(), fmt, profile)


@pytest.mark.parametrize(
    "profile",
    [
        _P3,
        icc_profiles.with_color_space(icc_profiles.linear_gray(), b"RGB "),
        icc_profiles.renamed_tag(icc_profiles.linear_gray(), b"kTRC", b"junk"),
    ],
    ids=["rgb", "color space", "no kTRC"],
)
def test_gray_is_left_alone_without_a_profile_to_use(profile) -> None:
    _assert_stored_unconverted(Image.effect_noise((80, 60), 60), "JPEG", profile)


@pytest.mark.parametrize("profile", [icc_profiles.cmyk(), _P3], ids=["cmyk", "rgb"])
def test_cmyk_is_stored_without_conversion(profile) -> None:
    _assert_stored_unconverted(_colored_noise().convert("CMYK"), "JPEG", profile)


def test_adobe_rgb_is_converted() -> None:
    data = _saved("RGB", (100, 180, 60), "JPEG", icc_profile=icc_profiles.adobe_rgb())

    red, green, blue = _cleaned(data, "JPEG").getpixel((8, 8))

    # Its green is further out than sRGB's, so the same numbers mean less red.
    assert red < 80 and abs(green - 181) <= 4 and blue < 56


def test_a_profile_with_a_table_is_refused_unread() -> None:
    """However many steps the table has. The picture is kept unconverted."""
    profile = icc_profiles.with_tag(icc_profiles.display_p3(), b"D2B0", icc_profiles.stages(16_000))
    data = _saved("RGB", _P3_RED, "JPEG", icc_profile=profile)

    started = time.monotonic()
    out = _cleaned(data, "JPEG")

    assert time.monotonic() - started < 5
    assert _near(out.getpixel((8, 8)), _P3_RED)


def test_turned_photo_with_a_profile_is_turned_and_converted() -> None:
    exif = Image.Exif()
    exif[274] = 6  # Orientation: rotate 90
    buf = io.BytesIO()
    Image.new("RGB", (64, 32), _P3_RED).save(
        buf, format="JPEG", exif=exif, icc_profile=icc_profiles.display_p3()
    )

    out = _cleaned(buf.getvalue(), "JPEG")

    assert (out.size, len(out.getexif())) == ((32, 64), 0)
    assert _near(out.getpixel((16, 32)), (255, 0, 0))


def test_pillow_can_read_color_profiles() -> None:
    assert features.check("littlecms2")


def test_stored_image_with_metadata_is_cleaned() -> None:
    exif = Image.Exif()
    exif[271] = "SpyCam Industries"
    notes = PngInfo()
    notes.add_text("Author", "SpyCam")
    photo, extra = Image.new("RGB", (64, 32)), Image.new("RGB", (64, 32))
    for fmt, options in {
        "JPEG": {"exif": exif},
        "PNG": {"pnginfo": notes},
        "WEBP": {"exif": exif},
        "GIF": {"comment": b"SpyCam"},
        "MPO": {"exif": exif, "save_all": True, "append_images": [extra]},
    }.items():
        buf = io.BytesIO()
        photo.save(buf, format=fmt, **options)
        assert b"SpyCam" in buf.getvalue()  # sanity
        data, _ = media_svc.check_stored_image(buf.getvalue(), max_px=1000)
        assert b"SpyCam" not in data, fmt
    for too_large, max_px in ((data, 40), (b"not an image", 1000)):
        with pytest.raises(ValueError):
            media_svc.check_stored_image(too_large, max_px=max_px)


@pytest.mark.parametrize("name", animations.CASES)
def test_animated_image_loses_its_metadata_and_nothing_else(name) -> None:
    content_type, plain, tagged = animations.CASES[name]

    clean = media_svc.sanitize_image(tagged, content_type, max_px=1000)

    assert animations.MARK not in clean
    assert animations.shown(clean) == animations.shown(tagged)
    assert clean == plain
    # Pillow reports no more than what comes with the first frame.
    for data in (tagged, plain + animations.MARK):
        assert media_svc.check_stored_image(data, max_px=1000) == (plain, content_type)


@pytest.mark.parametrize("name", animations.CASES)
def test_clean_animated_image_is_stored_as_it_is(name) -> None:
    content_type, plain, _ = animations.CASES[name]
    assert media_svc.sanitize_image(plain, content_type, max_px=1000) == plain
    assert media_svc.check_stored_image(plain, max_px=1000) == (plain, content_type)


@pytest.mark.parametrize("sizes", [(1,), (3,), (5,), (3, 1), (4, 4)])
def test_a_gif_with_timing_of_a_wrong_size_gets_its_thumbnail(sizes) -> None:
    clean = animations.CASES["GIF"].clean
    parts = animations.gif_parts(clean)
    assert parts[4][:3] == b"!\xf9\4"  # sanity: for the second frame
    wrong = animations.gif_extension(0xF9, *map(bytes, sizes))
    data, without = (b"".join([*parts[:4], *part, *parts[5:]]) for part in ([wrong], []))

    uploaded = media_svc.sanitize_image(data, "image/gif", max_px=1000)
    imported, _ = media_svc.check_stored_image(data, max_px=1000)

    assert uploaded == imported == without
    assert worker._render_thumbnail(uploaded) == worker._render_thumbnail(clean)


def test_an_imported_animated_image_is_not_opened_again_to_clean_it(monkeypatch) -> None:
    opened = []

    def open_image(data: bytes) -> Image.Image:
        opened.append(data)
        return Image.open(io.BytesIO(data))

    monkeypatch.setattr(media_svc, "open_image", open_image)
    for name, (content_type, plain, tagged) in animations.CASES.items():
        opened.clear()
        assert media_svc.check_stored_image(tagged, max_px=1000) == (plain, content_type)
        assert len(opened) == 2, name  # the first is for its structure, and can't be used again


@pytest.mark.parametrize("bits", [1, 2, 4, 8])
def test_a_png_without_its_palette_is_refused(bits) -> None:
    buf = io.BytesIO()
    Image.linear_gradient("L").quantize(2**bits).save(buf, format="PNG", bits=bits)
    parts = animations.png_parts(buf.getvalue())
    assert parts[1][16:18] == bytes([bits, 3]) and parts[2][4:8] == b"PLTE"  # sanity
    with pytest.raises(ValueError, match="not a valid image"):
        media_svc.sanitize_image(b"".join(parts[:2] + parts[3:]), "image/png", max_px=1000)


@pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP", "GIF"])
async def test_cut_off_image_is_422(media_env, fmt) -> None:
    """A JPEG's structure check passes without decoding, so a partial file only
    fails once its pixels are read."""
    client, _, world, entity = media_env
    buf = io.BytesIO()
    Image.effect_noise((200, 200), 80).save(buf, format=fmt)
    resp = await _upload(
        client,
        world["id"],
        entity["id"],
        data=buf.getvalue()[: buf.tell() // 2],
        content_type=f"image/{fmt.lower()}",
    )
    assert resp.status_code == 422
    assert resp.json()["detail"] == "File is not a valid image"


async def test_exif_stripped_on_upload(media_env) -> None:
    client, _, world, entity = media_env
    original = _jpeg_with_exif()
    assert Image.open(io.BytesIO(original)).getexif()  # sanity: EXIF in
    resp = await _upload(
        client,
        world["id"],
        entity["id"],
        data=original,
        content_type="image/jpeg",
        filename="spy.jpg",
    )
    assert resp.status_code == 201, resp.text
    served = await client.get(f"/api/worlds/{world['id']}/media/{resp.json()['id']}/file")
    assert served.status_code == 200
    img = Image.open(io.BytesIO(served.content))
    assert img.format == "JPEG"  # format preserved
    assert not dict(img.getexif())  # EXIF gone


async def test_animated_gif_passes_through_unchanged(media_env) -> None:
    client, _, world, entity = media_env
    gif = _animated_gif()
    resp = await _upload(
        client,
        world["id"],
        entity["id"],
        data=gif,
        content_type="image/gif",
        filename="wave.gif",
    )
    assert resp.status_code == 201, resp.text
    served = await client.get(f"/api/worlds/{world['id']}/media/{resp.json()['id']}/file")
    # Byte-identical: animation frames survive (re-encode would drop them).
    assert served.content == gif


@pytest.mark.parametrize("name", ["PNG", "WebP"])
async def test_animated_image_cut_off_in_its_last_frame_is_422(media_env, name) -> None:
    client, _, world, entity = media_env
    content_type, plain, _ = animations.CASES[name]
    resp = await _upload(
        client, world["id"], entity["id"], data=plain[:-12], content_type=content_type
    )
    assert resp.status_code == 422
    assert resp.json()["detail"] == "File is not a valid image"


@pytest.mark.parametrize("name", animations.BROKEN_GIFS)
async def test_a_broken_gif_keeps_its_whole_frames(media_env, name) -> None:
    client, _, world, entity = media_env
    data, whole = animations.BROKEN_GIFS[name]
    resp = await _upload(
        client, world["id"], entity["id"], data=data, content_type="image/gif", filename="a.gif"
    )
    if not whole:
        assert resp.status_code == 422
        assert resp.json()["detail"] == "File is not a valid image"
        return
    assert resp.status_code == 201, resp.text
    served = await client.get(f"/api/worlds/{world['id']}/media/{resp.json()['id']}/file")
    clean = animations.CASES["GIF"].clean
    assert animations.shown(served.content)[3] == animations.shown(clean)[3][:whole]
    assert worker._render_thumbnail(served.content) == worker._render_thumbnail(clean)


@pytest.mark.parametrize("name", ["GIF", "GIF, RGBA"])
def test_a_gif_cut_off_anywhere_is_judged_by_its_whole_frames(name) -> None:
    """Whatever Pillow makes of it, which depends on where the cut is."""
    _, clean, _ = animations.CASES[name]
    first_end = len(b"".join(animations.gif_parts(clean)[:4]))
    for end in range(len(clean)):
        # One byte less, and every pixel is still there
        if end < first_end - 1:
            for check in (
                lambda data: media_svc.sanitize_image(data, "image/gif", max_px=1000),
                lambda data: media_svc.check_stored_image(data, max_px=1000),
            ):
                with pytest.raises(ValueError, match="not a valid image"):
                    check(clean[:end])
            continue
        uploaded = media_svc.sanitize_image(clean[:end], "image/gif", max_px=1000)
        imported, _ = media_svc.check_stored_image(clean[:end], max_px=1000)
        for kept in (uploaded, imported):
            assert animations.shown(kept)[3][0][1] == animations.shown(clean)[3][0][1], end
        if end >= first_end:
            assert imported == strip_metadata(clean[:end], "image/gif"), end


@pytest.mark.parametrize(
    ("route", "name"),
    [
        *[("entity", name) for name in ("PNG", "WebP", "GIF")],
        *[(route, name) for route in ("map", "cover") for name in ("PNG", "WebP")],
    ],
)
async def test_animated_image_is_stored_without_its_metadata(media_env, route, name) -> None:
    client, _, world, entity = media_env
    content_type, plain, tagged = animations.CASES[name]
    base = f"/api/worlds/{world['id']}"
    media = await _upload_as(client, world, entity, route, tagged, content_type)
    served = await client.get(
        {
            "entity": f"{base}/media/{media['id']}/file",
            "map": f"{base}/maps/{media['id']}/file",
            "cover": f"{base}/cover",
        }[route]
    )
    assert served.status_code == 200
    assert served.content == plain


async def test_portrait_upload_swaps_existing(media_env) -> None:
    client, _, world, entity = media_env
    first = (await _upload(client, world["id"], entity["id"], role="portrait")).json()
    second = (await _upload(client, world["id"], entity["id"], role="portrait")).json()
    listing = (await client.get(f"/api/worlds/{world['id']}/entities/{entity['id']}/media")).json()
    roles = {m["id"]: m["media_role"] for m in listing}
    assert roles[first["id"]] == "gallery"  # demoted, not deleted
    assert roles[second["id"]] == "portrait"


async def _portraits_and_files(database_engine) -> tuple[list, list[str]]:
    """(every media row as (id, role), those of their files that are there)"""
    async with database_engine.connect() as conn:
        rows = (await conn.execute(text("SELECT id, media_role, object_key FROM media"))).all()
    for row in rows:
        assert await storage.get_object_bytes(row.object_key)
    return [(str(row.id), row.media_role) for row in rows], [row.object_key for row in rows]


async def _is_stored(key: str) -> bool:
    try:
        await storage.get_object_bytes(key)
    except ClientError:
        return False
    return True


async def test_nobody_waits_for_storage_while_a_portrait_is_replaced(
    media_env, monkeypatch
) -> None:
    client, _, world, entity = media_env
    await _upload(client, world["id"], entity["id"], role="portrait")
    put_object, keys = storage.put_object, []
    storing, answer = asyncio.Event(), asyncio.Event()

    async def held_put(key: str, *args) -> None:
        keys.append(key)
        await put_object(key, *args)
        storing.set()
        await answer.wait()

    monkeypatch.setattr(storage, "put_object", held_put)
    upload = asyncio.create_task(_upload(client, world["id"], entity["id"], role="portrait"))
    base = f"/api/worlds/{world['id']}"
    try:
        async with asyncio.timeout(5):
            await storing.wait()
            deleted = await client.delete(f"{base}/entities/{entity['id']}")
            renamed = await client.patch(base, json={"name": "Brea"})
    finally:
        answer.set()
    assert (deleted.status_code, renamed.status_code) == (204, 200)
    assert (await upload).status_code == 404
    assert not await _is_stored(keys[0])


async def test_a_failed_storage_call_leaves_the_portrait_as_it_was(
    media_env, database_engine, monkeypatch
) -> None:
    client, _, world, entity = media_env
    old = (await _upload(client, world["id"], entity["id"], role="portrait")).json()

    async def fail(*args) -> None:
        raise RuntimeError("storage is down")

    monkeypatch.setattr(storage, "put_object", fail)
    resp = await _upload(client, world["id"], entity["id"], role="portrait")
    assert resp.status_code == 502
    rows, _ = await _portraits_and_files(database_engine)
    assert rows == [(old["id"], "portrait")]


async def test_an_upload_whose_row_cannot_be_saved_leaves_no_file(media_env, monkeypatch) -> None:
    client, _, world, entity = media_env
    put_object, keys = storage.put_object, []

    async def record_put(key: str, *args) -> None:
        keys.append(key)
        await put_object(key, *args)

    async def fail(*args) -> int:
        raise RuntimeError("no database")

    monkeypatch.setattr(storage, "put_object", record_put)
    monkeypatch.setattr(media_svc, "next_sort_order", fail)
    with pytest.raises(RuntimeError):
        await _upload(client, world["id"], entity["id"])
    assert keys
    assert not await _is_stored(keys[0])


async def test_two_portraits_at_the_same_moment_leave_one(
    media_env, database_engine, monkeypatch
) -> None:
    client, _, world, entity = media_env
    old = (await _upload(client, world["id"], entity["id"], role="portrait")).json()
    put_object, keys = storage.put_object, []

    async def record_put(key: str, *args) -> None:
        keys.append(key)
        await put_object(key, *args)

    monkeypatch.setattr(storage, "put_object", record_put)
    held = "SELECT 1 FROM media WHERE id = :id FOR UPDATE"
    async with rows_held(database_engine, held, id=old["id"]) as until_waiting:
        uploads = [
            asyncio.create_task(_upload(client, world["id"], entity["id"], role="portrait"))
            for _ in range(2)
        ]
        await until_waiting(2)
    answers = [await upload for upload in uploads]
    assert sorted(answer.status_code for answer in answers) == [201, 409]
    rows, stored = await _portraits_and_files(database_engine)
    assert sorted(role for _, role in rows) == ["gallery", "portrait"]
    assert [await _is_stored(key) for key in keys] == [key in stored for key in keys]


async def test_an_entity_deleted_as_its_upload_is_saved_leaves_no_file(
    media_env, database_engine, monkeypatch
) -> None:
    client, _, world, entity = media_env
    old = (await _upload(client, world["id"], entity["id"], role="portrait")).json()
    put_object, keys = storage.put_object, []

    async def record_put(key: str, *args) -> None:
        keys.append(key)
        await put_object(key, *args)

    monkeypatch.setattr(storage, "put_object", record_put)
    held = "SELECT 1 FROM media WHERE id = :id FOR UPDATE"
    url = f"/api/worlds/{world['id']}/entities/{entity['id']}"
    async with rows_held(database_engine, held, id=old["id"]) as until_waiting:
        upload = asyncio.create_task(_upload(client, world["id"], entity["id"], role="portrait"))
        await until_waiting(1)
        deletion = asyncio.create_task(client.delete(url))
        await until_waiting(2)
    assert ((await upload).status_code, (await deletion).status_code) == (201, 204)
    assert not await _is_stored(keys[0])


async def test_an_upload_cancelled_while_it_waits_for_a_lock_leaves_no_file(
    media_env, database_engine, monkeypatch
) -> None:
    client, _, world, entity = media_env
    put_object, keys = storage.put_object, []

    async def record_put(key: str, *args) -> None:
        keys.append(key)
        await put_object(key, *args)

    monkeypatch.setattr(storage, "put_object", record_put)
    held = "SELECT 1 FROM entities WHERE id = :id FOR UPDATE"
    async with rows_held(database_engine, held, id=entity["id"]) as until_waiting:
        upload = asyncio.create_task(_upload(client, world["id"], entity["id"]))
        await until_waiting(1)
        upload.cancel()
        with pytest.raises(asyncio.CancelledError):
            await upload
    assert await _portraits_and_files(database_engine) == ([], [])
    assert keys
    assert not await _is_stored(keys[0])


@pytest.mark.parametrize("took_effect", [True, False])
async def test_an_upload_keeps_its_file_when_its_commit_gets_no_answer(
    media_env, database_engine, monkeypatch, took_effect
) -> None:
    """The row may be there, or still come: better a file without a row than a
    picture without its file."""
    client, _, world, entity = media_env
    put_object, commit, keys = storage.put_object, AsyncSession.commit, []

    async def record_put(key: str, *args) -> None:
        keys.append(key)
        await put_object(key, *args)

    async def commit_without_an_answer(session: AsyncSession) -> None:
        rows = (*session.new, *session.identity_map.values())
        if not any(isinstance(row, Media) for row in rows):
            return await commit(session)
        if took_effect:
            await commit(session)
        raise ConnectionError("the database went away")

    monkeypatch.setattr(storage, "put_object", record_put)
    monkeypatch.setattr(AsyncSession, "commit", commit_without_an_answer)
    with pytest.raises(ConnectionError):
        await _upload(client, world["id"], entity["id"])
    assert await _is_stored(keys[0])
    _, stored = await _portraits_and_files(database_engine)
    assert stored == (keys if took_effect else [])


async def test_an_upload_does_not_wait_for_a_change_to_the_calendars(
    media_env, database_engine
) -> None:
    """Nor the other way round, so an upload locks the world no stronger."""
    client, _, world, entity = media_env
    held = "SELECT 1 FROM worlds WHERE id = :id FOR NO KEY UPDATE"
    async with rows_held(database_engine, held, id=world["id"]), asyncio.timeout(5):
        resp = await _upload(client, world["id"], entity["id"], role="portrait")
    assert resp.status_code == 201, resp.text


async def test_patch_role_and_sort_order(media_env) -> None:
    client, _, world, entity = media_env
    a = (await _upload(client, world["id"], entity["id"], role="portrait")).json()
    b = (await _upload(client, world["id"], entity["id"])).json()
    url = f"/api/worlds/{world['id']}/media/{b['id']}"
    resp = await client.patch(url, json={"media_role": "portrait", "sort_order": 5})
    assert resp.status_code == 200, resp.text
    assert resp.json()["media_role"] == "portrait"
    assert resp.json()["sort_order"] == 5
    listing = (await client.get(f"/api/worlds/{world['id']}/entities/{entity['id']}/media")).json()
    assert {m["id"]: m["media_role"] for m in listing}[a["id"]] == "gallery"
    # Nulls rejected on non-nullable PATCH fields.
    assert (await client.patch(url, json={"media_role": None})).status_code == 422
    assert (await client.patch(url, json={"media_role": "banner"})).status_code == 422


async def test_serving_headers_and_304(media_env) -> None:
    client, _, world, entity = media_env
    media = (await _upload(client, world["id"], entity["id"])).json()
    url = f"/api/worlds/{world['id']}/media/{media['id']}/file"
    resp = await client.get(url)
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "image/png"
    assert resp.headers["cache-control"] == "private, max-age=3600"
    assert resp.headers["content-length"] == str(len(resp.content))
    etag = resp.headers["etag"]
    resp = await client.get(url, headers={"If-None-Match": etag})
    assert resp.status_code == 304
    assert resp.content == b""


async def test_open_download_holds_no_connection(media_env) -> None:
    client, _, world, entity = media_env
    # Noise doesn't compress, so this is read from storage in many pieces.
    buf = io.BytesIO()
    Image.frombytes("RGB", (600, 600), os.urandom(600 * 600 * 3)).save(buf, format="PNG")
    media = (await _upload(client, world["id"], entity["id"], data=buf.getvalue())).json()
    path = f"/api/worlds/{world['id']}/media/{media['id']}/file"
    cookies = "; ".join(f"{name}={value}" for name, value in client.cookies.items())
    # Raw ASGI, because httpx's transport reads a whole response before
    # returning it. The app has its own pool; the login is in the database.
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "root_path": "",
        "query_string": b"",
        "headers": [(b"host", b"test"), (b"cookie", cookies.encode())],
        "client": ("127.0.0.1", 123),
        "server": ("test", 80),
    }
    requests = [{"type": "http.request", "body": b"", "more_body": False}]
    statuses: list[int] = []
    received = bytearray()
    first_chunk, read_on = asyncio.Event(), asyncio.Event()

    async def receive():
        if requests:
            return requests.pop()
        return await asyncio.Future()  # the client never disconnects

    async def send(message):
        if message["type"] == "http.response.start":
            statuses.append(message["status"])
        elif message.get("body"):
            received.extend(message["body"])
            first_chunk.set()
            await read_on.wait()

    app = create_app()
    async with LifespanManager(app):
        download = asyncio.create_task(app(scope, receive, send))
        try:
            await asyncio.wait_for(first_chunk.wait(), timeout=10)
            assert statuses == [200]
            assert len(received) < media["size_bytes"]  # still downloading
            assert app.state.engine.pool.checkedout() == 0
        finally:
            read_on.set()
            await asyncio.wait_for(download, timeout=10)
    assert len(received) == media["size_bytes"]


async def test_thumb_404_until_ready(media_env) -> None:
    client, _, world, entity = media_env
    media = (await _upload(client, world["id"], entity["id"])).json()
    resp = await client.get(f"/api/worlds/{world['id']}/media/{media['id']}/thumb")
    assert resp.status_code == 404  # pending — Task 6's worker flips it


async def test_permissions_and_world_scoping(media_env, bob, grant_role) -> None:
    client, _, world, entity = media_env
    bob_client, bob_user = bob
    media = (await _upload(client, world["id"], entity["id"])).json()
    file_url = f"/api/worlds/{world['id']}/media/{media['id']}/file"
    # Non-member: the world itself is invisible — 404, never 403.
    assert (await bob_client.get(file_url)).status_code == 404
    await grant_role(world["id"], bob_user["id"], "viewer")
    # Viewer: may read...
    assert (await bob_client.get(file_url)).status_code == 200
    assert (
        await bob_client.get(f"/api/worlds/{world['id']}/entities/{entity['id']}/media")
    ).status_code == 200
    # ...but not write (403 fires in the dependency, before any enqueue).
    assert (await _upload(bob_client, world["id"], entity["id"])).status_code == 403
    assert (
        await bob_client.delete(f"/api/worlds/{world['id']}/media/{media['id']}")
    ).status_code == 403
    # A media id from world A is invisible through world B's path.
    other = (await client.post("/api/worlds", json={"name": "Other"})).json()
    assert (
        await client.get(f"/api/worlds/{other['id']}/media/{media['id']}/file")
    ).status_code == 404


async def test_delete_removes_row_and_objects(media_env) -> None:
    client, _, world, entity = media_env
    media = (await _upload(client, world["id"], entity["id"])).json()
    key = f"worlds/{world['id']}/media/{media['id']}/original.png"
    assert await storage.get_object_bytes(key)  # object landed
    resp = await client.delete(f"/api/worlds/{world['id']}/media/{media['id']}")
    assert resp.status_code == 204
    listing = (await client.get(f"/api/worlds/{world['id']}/entities/{entity['id']}/media")).json()
    assert listing == []
    from botocore.exceptions import ClientError

    with pytest.raises(ClientError):
        await storage.get_object_bytes(key)  # object gone too


async def test_deleting_entity_removes_its_stored_objects(media_env) -> None:
    """Media.entity_id is ondelete=CASCADE, so the row vanishes with the
    entity — but nothing used to call storage.delete_object on that path.
    The object then sits in the bucket forever with no row left that could
    ever identify it for cleanup."""
    client, _, world, entity = media_env
    media = (await _upload(client, world["id"], entity["id"])).json()
    key = f"worlds/{world['id']}/media/{media['id']}/original.png"
    assert await storage.get_object_bytes(key)  # object landed

    resp = await client.delete(f"/api/worlds/{world['id']}/entities/{entity['id']}")
    assert resp.status_code == 204

    from botocore.exceptions import ClientError

    with pytest.raises(ClientError):
        await storage.get_object_bytes(key)  # object gone too


async def test_non_ascii_filename_is_servable(media_env) -> None:
    """Starlette encodes headers as latin-1, so a CJK filename interpolated
    raw into Content-Disposition crashes every serve route — permanently,
    since nothing can rename a stored file."""
    client, _, world, entity = media_env
    media = (await _upload(client, world["id"], entity["id"], filename="世界地図.png")).json()

    response = await client.get(f"/api/worlds/{world['id']}/media/{media['id']}/file")

    assert response.status_code == 200
    disposition = response.headers["content-disposition"]
    # RFC 6266: an ASCII-safe fallback for old clients, plus the real name.
    assert "filename*=UTF-8''" in disposition
    assert "%E4%B8%96%E7%95%8C" in disposition  # 世界, percent-encoded


async def test_unknown_ids_404(media_env) -> None:
    client, _, world, entity = media_env
    assert (
        await _upload(client, world["id"], str(uuid.uuid4()))
    ).status_code == 404  # unknown entity
    assert (
        await client.get(f"/api/worlds/{world['id']}/media/{uuid.uuid4()}/file")
    ).status_code == 404


class _Decodes:
    """Takes the place of the two functions that decode an upload, and records
    how many of them ran at once."""

    def __init__(self) -> None:
        self.running = self.most = 0
        self.lock = threading.Lock()
        self.meet: threading.Barrier | None = None

    def work(self) -> None:
        with self.lock:
            self.running += 1
            self.most = max(self.most, self.running)
        try:
            if self.meet:
                self.meet.wait()  # gets through only if another is here too
            else:
                time.sleep(0.3)
        finally:
            with self.lock:
                self.running -= 1

    def clean(self, data: bytes, declared_type: str, *, max_px: int) -> bytes:
        self.work()
        return data

    def check(self, data: bytes, *, max_px: int) -> tuple[bytes, str]:
        self.work()
        return data, "image/png"


@pytest.fixture
def decodes(monkeypatch) -> _Decodes:
    stub = _Decodes()
    monkeypatch.setattr(media_svc, "sanitize_image", stub.clean)
    monkeypatch.setattr(media_svc, "check_stored_image", stub.check)
    return stub


async def _upload_as(
    client, world, entity, route: str, data: bytes, content_type: str = "image/png"
) -> dict:
    files = {"file": ("art.png", data, content_type)}
    if route == "entity":
        resp = await _upload(
            client, world["id"], entity["id"], data=data, content_type=content_type
        )
    elif route == "map":
        resp = await client.post(
            f"/api/worlds/{world['id']}/maps", files=files, data={"name": "Coast"}
        )
    else:
        resp = await client.post(f"/api/worlds/{world['id']}/cover", files=files)
    assert resp.status_code in (200, 201), resp.text
    return resp.json()


@pytest.mark.parametrize("route", ["entity", "map", "cover"])
async def test_large_images_are_decoded_one_at_a_time(media_env, decodes, route) -> None:
    client, _, world, entity = media_env
    large = _png(size=(5000, 5000))
    await asyncio.gather(*(_upload_as(client, world, entity, route, large) for _ in range(2)))
    assert decodes.most == 1


@pytest.mark.parametrize("route", ["entity", "map", "cover"])
async def test_small_images_are_decoded_side_by_side(media_env, decodes, route) -> None:
    client, _, world, entity = media_env
    decodes.meet = threading.Barrier(2, timeout=10)
    small = _png(size=(500, 500))
    await asyncio.gather(*(_upload_as(client, world, entity, route, small) for _ in range(2)))
    assert decodes.most == 2


async def test_an_import_and_an_upload_take_turns(media_env, decodes) -> None:
    client, _, world, entity = media_env
    large = _png(size=(5000, 5000))
    await _upload_as(client, world, entity, "cover", large)
    exported = await client.get(f"/api/worlds/{world['id']}/export")
    assert exported.status_code == 200, exported.text
    decodes.most = 0

    imported, _ = await asyncio.gather(
        client.post("/api/worlds/import", files={"file": ("world.zip", exported.content)}),
        _upload_as(client, world, entity, "cover", large),
    )

    assert imported.status_code == 201, imported.text
    assert decodes.most == 1


_PEAK_MEMORY = """
import sys
from app.services import media
with open(sys.argv[1], "rb") as file:
    media.sanitize_image(file.read(), "image/jpeg", max_px=16384)
with open("/proc/self/status") as status:
    print(next(line.split()[1] for line in status if line.startswith("VmHWM:")))
"""


@pytest.mark.skipif(sys.platform != "linux", reason="reads the peak from /proc")
@pytest.mark.parametrize(
    "profile", [None, icc_profiles.display_p3()], ids=["no profile", "Display P3"]
)
def test_cleaning_a_huge_upright_photo_holds_one_copy_of_it(tmp_path, profile) -> None:
    photo = tmp_path / "huge.jpg"
    image = Image.new("RGB", (64, 64), (10, 120, 200)).resize((10900, 10900))
    image.save(photo, icc_profile=profile)
    # A new interpreter, whose peak owes nothing to what ran before.
    run = subprocess.run(
        [sys.executable, "-c", _PEAK_MEMORY, str(photo)],
        cwd=Path(__file__).resolve().parent.parent,
        capture_output=True,
        text=True,
        check=True,
    )
    assert int(run.stdout) < 700 * 1024  # KiB


@pytest.mark.skipif(sys.platform != "linux", reason="reads the peak from /proc")
def test_refusing_a_profile_with_a_table_takes_little_memory(tmp_path) -> None:
    """It's refused unread, and the picture is kept unconverted."""
    photo = tmp_path / "small.jpg"
    Image.new("RGB", (16, 16)).save(photo, icc_profile=icc_profiles.huge_table())
    run = subprocess.run(
        [sys.executable, "-c", _PEAK_MEMORY, str(photo)],
        cwd=Path(__file__).resolve().parent.parent,
        capture_output=True,
        text=True,
        check=True,
    )
    assert int(run.stdout.split()[-1]) < 250 * 1024  # KiB


@asynccontextmanager
async def _waiting_upload(client, url: str, **fields) -> AsyncIterator[tuple]:
    """(app, upload) with a large image held back from being decoded, as if
    others were ahead of it. It gets its turn when the block ends."""
    app = create_app()

    async def record(*job: object) -> bool:
        return True

    app.dependency_overrides[get_enqueuer] = lambda: record
    files = {"file": ("art.png", _png(size=(5000, 5000)), "image/png")}
    async with app_client(headers=CSRF_HEADER, app=app) as uploader:
        uploader.cookies = client.cookies
        async with media_svc._large_images:
            upload = asyncio.create_task(uploader.post(url, files=files, data=fields))
            async with asyncio.timeout(10):
                while not media_svc._large_images.statistics().tasks_waiting:
                    assert not upload.done(), upload.result().text
                    await asyncio.sleep(0.01)
            yield app, upload
        await upload


async def _upload_target(client, world, entity, kind: str) -> tuple[str, dict, str]:
    """(where to upload, its form fields, what to delete to make that 404)"""
    base = f"/api/worlds/{world['id']}"
    if kind == "entity":
        entity_url = f"{base}/entities/{entity['id']}"
        return f"{entity_url}/media", {}, entity_url
    if kind == "new map":
        return f"{base}/maps", {"name": "Coast"}, base
    if kind == "map image":
        files = {"file": ("art.png", _png(), "image/png")}
        created = await client.post(f"{base}/maps", files=files, data={"name": "Coast"})
        map_url = f"{base}/maps/{created.json()['id']}"
        return f"{map_url}/image", {}, map_url
    return f"{base}/cover", {}, base


@pytest.mark.parametrize("kind", ["entity", "new map", "map image", "cover"])
async def test_a_waiting_upload_holds_no_connection(media_env, kind) -> None:
    client, _, world, entity = media_env
    url, fields, _ = await _upload_target(client, world, entity, kind)
    async with _waiting_upload(client, url, **fields) as (app, upload):
        assert app.state.engine.pool.checkedout() == 0
    assert upload.result().status_code in (200, 201), upload.result().text


@pytest.mark.parametrize("kind", ["entity", "new map", "map image", "cover"])
async def test_reads_answer_while_more_uploads_than_connections_are_being_stored(
    media_env, monkeypatch, kind
) -> None:
    client, _, world, entity = media_env
    url, fields, _ = await _upload_target(client, world, entity, kind)
    app = create_app()

    async def record(*job: object) -> bool:
        return True

    put_object, storing, answer = storage.put_object, asyncio.Semaphore(0), asyncio.Event()

    async def held_put(key: str, *args) -> None:
        storing.release()
        await answer.wait()
        await put_object(key, *args)

    monkeypatch.setattr(storage, "put_object", held_put)
    app.dependency_overrides[get_enqueuer] = lambda: record
    async with app_client(headers=CSRF_HEADER, app=app) as uploader:
        uploader.cookies = client.cookies
        pool = app.state.engine.pool
        files = {"file": ("art.png", _png(), "image/png")}
        uploads = [
            asyncio.create_task(uploader.post(url, files=files, data=fields))
            for _ in range(pool.size() + pool._max_overflow + 1)
        ]
        try:
            async with asyncio.timeout(10):
                for _ in uploads:
                    await storing.acquire()
            assert pool.checkedout() == 0
            async with asyncio.timeout(5):
                resp = await uploader.get(f"/api/worlds/{world['id']}")
            assert resp.status_code == 200
        finally:
            answer.set()
            answers = await asyncio.gather(*uploads)
    assert {answer.status_code for answer in answers} <= {200, 201}


@pytest.mark.parametrize("kind", ["map image", "cover"])
async def test_no_connection_is_held_while_replaced_files_are_deleted(
    media_env, monkeypatch, kind
) -> None:
    client, _, world, entity = media_env
    url, _, _ = await _upload_target(client, world, entity, kind)
    app = create_app()

    async def record(*job: object) -> bool:
        return True

    held: list[int] = []

    async def delete_object(key: str) -> None:
        held.append(app.state.engine.pool.checkedout())

    app.dependency_overrides[get_enqueuer] = lambda: record
    async with app_client(headers=CSRF_HEADER, app=app) as uploader:
        uploader.cookies = client.cookies
        monkeypatch.setattr(storage, "delete_object", delete_object)
        for _ in range(2):  # a first cover replaces nothing
            resp = await uploader.post(url, files={"file": ("art.png", _png(), "image/png")})
            assert resp.status_code == 200, resp.text
    assert held
    assert set(held) == {0}


async def _stored_images(database_engine) -> set[str]:
    """What the database has the keys of."""
    query = text(
        "SELECT object_key FROM media UNION SELECT object_key FROM maps"
        " UNION SELECT cover_object_key FROM worlds WHERE cover_object_key IS NOT NULL"
    )
    async with database_engine.connect() as conn:
        return set(await conn.scalars(query))


@pytest.mark.parametrize("kind", ["map image", "cover"])
async def test_replacements_at_the_same_time_leave_one_image(
    media_env, database_engine, monkeypatch, kind
) -> None:
    client, _, world, entity = media_env
    url, _, _ = await _upload_target(client, world, entity, kind)
    put_object, keys, together = storage.put_object, [], asyncio.Barrier(3)

    async def put_and_wait(key: str, *args) -> None:
        keys.append(key)
        await put_object(key, *args)
        async with asyncio.timeout(10):
            await together.wait()

    monkeypatch.setattr(storage, "put_object", put_and_wait)
    files = {"file": ("art.png", _png(), "image/png")}
    answers = await asyncio.gather(*(client.post(url, files=files) for _ in range(3)))
    assert [answer.status_code for answer in answers] == [200] * 3
    images = await asyncio.gather(*map(storage.get_object_bytes, keys), return_exceptions=True)
    left = [key for key, image in zip(keys, images, strict=True) if isinstance(image, bytes)]
    assert set(left) == await _stored_images(database_engine)


no_longer_allowed = pytest.mark.parametrize(
    ("change", "answer"),
    [("deleted", 404), ("removed", 404), ("demoted", 403), ("account deleted", 404)],
)


@pytest.fixture
async def doomed_upload(media_env, bob, grant_role, database_engine, kind, change):
    """(client of an editor, where to upload, the form fields, what makes
    `change` happen: afterwards the upload isn't allowed anymore, or what it's
    for is gone). That gives the images which are there then."""
    client, _, world, entity = media_env
    editor, editor_user = bob
    await grant_role(world["id"], editor_user["id"], "editor")
    url, fields, doomed = await _upload_target(client, world, entity, kind)
    member = f"/api/worlds/{world['id']}/members/{editor_user['id']}"

    async def make_it_happen() -> set:
        if change == "deleted":
            resp = await client.delete(doomed)
        elif change == "removed":
            resp = await client.delete(member)
        elif change == "demoted":
            resp = await client.patch(member, json={"role": "viewer"})
        else:
            resp = await editor.post(
                "/api/auth/delete-account", json={"password": BOB_USER["password"]}
            )
        assert resp.status_code in (200, 204), resp.text
        return await _stored_images(database_engine)

    return editor, url, fields, make_it_happen


@no_longer_allowed
@pytest.mark.parametrize("kind", ["entity", "new map", "map image", "cover"])
async def test_an_upload_no_longer_allowed_after_it_waited_changes_nothing(
    doomed_upload, database_engine, answer
) -> None:
    editor, url, fields, make_it_happen = doomed_upload
    async with _waiting_upload(editor, url, **fields) as (_, upload):
        before = await make_it_happen()
    assert upload.result().status_code == answer, upload.result().text
    assert await _stored_images(database_engine) == before


@no_longer_allowed
@pytest.mark.parametrize("kind", ["entity", "new map", "map image", "cover"])
async def test_an_upload_no_longer_allowed_once_it_is_stored_leaves_nothing(
    doomed_upload, database_engine, monkeypatch, answer
) -> None:
    editor, url, fields, make_it_happen = doomed_upload
    put_object, stored = storage.put_object, {}

    async def put_meanwhile(key: str, *args) -> None:
        await put_object(key, *args)
        stored[key] = await make_it_happen()

    monkeypatch.setattr(storage, "put_object", put_meanwhile)
    files = {"file": ("art.png", _png(), "image/png")}
    resp = await editor.post(url, files=files, data=fields)
    assert resp.status_code == answer, resp.text
    [(key, before)] = stored.items()
    assert await _stored_images(database_engine) == before
    assert not await _is_stored(key)


@pytest.mark.parametrize("kind", ["map image", "cover"])
async def test_a_replacement_that_waited_removes_the_image_it_replaces(
    media_env, database_engine, kind
) -> None:
    client, _, world, entity = media_env
    url, fields, _ = await _upload_target(client, world, entity, kind)
    column = (
        "SELECT object_key FROM maps"
        if kind == "map image"
        else ("SELECT cover_object_key FROM worlds")
    )
    async with _waiting_upload(client, url, **fields) as (_, upload):
        # A small one doesn't wait, and replaces the image in the meantime.
        meantime = await client.post(url, files={"file": ("new.png", _png(), "image/png")})
        assert meantime.status_code == 200, meantime.text
        async with database_engine.connect() as conn:
            replaced = await conn.scalar(text(column))
    assert upload.result().status_code == 200, upload.result().text
    with pytest.raises(ClientError):
        await storage.get_object_bytes(replaced)
