"""process_map_image tested by DIRECT call with the test engine's
sessionmaker (same pattern as test_thumbnails.py) — no Redis, real object storage."""

import io
import subprocess
import sys
import uuid

import pytest
from PIL import Image
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings
from app.services import media as media_svc
from app.services import storage
from app.worker import process_map_image
from tests.test_maps import _png, _upload_map, maps_env  # noqa: F401  (fixture reuse)


async def _row(database_engine, map_id):
    async with database_engine.connect() as conn:
        return (
            await conn.execute(
                text(
                    "SELECT image_status, render_key, thumb_key, object_key FROM maps WHERE id = :i"
                ),
                {"i": map_id},
            )
        ).one()


def _ctx(database_engine):
    return {"sessionmaker": async_sessionmaker(database_engine, expire_on_commit=False)}


def test_worker_import_raises_pillow_pixel_limit():
    """The worker must share the API's decode limit. It reached Pillow's
    default because nothing in its import graph pulled in services.media, so
    large-but-legal maps uploaded fine then failed rendering permanently.

    Runs in a subprocess: in-process, pytest has already imported
    services.media for other tests, which would mask the drift.
    """
    result = subprocess.run(
        [
            sys.executable,
            "-c",
            "import app.worker; from PIL import Image; print(Image.MAX_IMAGE_PIXELS)",
        ],
        capture_output=True,
        text=True,
        check=True,
    )

    assert int(result.stdout.strip()) == media_svc.MAX_TOTAL_PIXELS


async def test_small_map_skips_rendition_but_gets_thumb(maps_env, database_engine):  # noqa: F811
    client, _, world = maps_env
    created = (await _upload_map(client, world, data=_png(size=(300, 200)))).json()
    await process_map_image(_ctx(database_engine), created["id"])
    status, render_key, thumb_key, _ = await _row(database_engine, created["id"])
    assert status == "ready"
    assert render_key is None  # within map_render_max_px -> original serves
    assert thumb_key is not None
    thumb = Image.open(io.BytesIO(await storage.get_object_bytes(thumb_key)))
    assert max(thumb.size) <= 512


async def test_large_map_gets_capped_webp_rendition(
    maps_env,  # noqa: F811
    database_engine,
    monkeypatch,
):
    client, _, world = maps_env
    created = (await _upload_map(client, world, data=_png(size=(1000, 400)))).json()
    monkeypatch.setattr("app.worker.get_settings", lambda: Settings(map_render_max_px=256))
    await process_map_image(_ctx(database_engine), created["id"])
    status, render_key, _, object_key = await _row(database_engine, created["id"])
    assert status == "ready"
    assert render_key is not None and render_key.endswith("/render.webp")
    assert render_key.rsplit("/", 1)[0] == object_key.rsplit("/", 1)[0]  # same rev dir
    rendition = Image.open(io.BytesIO(await storage.get_object_bytes(render_key)))
    assert max(rendition.size) == 256
    assert rendition.size[0] / rendition.size[1] == pytest.approx(2.5, rel=0.02)


async def test_missing_original_lands_failed(maps_env, database_engine):  # noqa: F811
    client, _, world = maps_env
    created = (await _upload_map(client, world)).json()
    _, _, _, object_key = await _row(database_engine, created["id"])
    await storage.delete_object(object_key)
    await process_map_image(_ctx(database_engine), created["id"])
    status, _, _, _ = await _row(database_engine, created["id"])
    assert status == "failed"


async def test_deleted_map_is_a_noop(database_engine):
    await process_map_image(_ctx(database_engine), str(uuid.uuid4()))  # must not raise


async def test_stale_rev_guard_skips_stamp(
    maps_env,  # noqa: F811
    database_engine,
    monkeypatch,
):
    """A concurrent image replacement swaps object_key while the job renders:
    the job's outputs describe the OLD image and must NOT be stamped — and
    the render/thumb it had already uploaded for that stale rev, now
    referenced by nothing, must be cleaned back out of the bucket."""
    from botocore.exceptions import ClientError

    from app.services import storage as storage_svc

    client, _, world = maps_env
    created = (await _upload_map(client, world, data=_png(size=(1000, 400)))).json()
    monkeypatch.setattr("app.worker.get_settings", lambda: Settings(map_render_max_px=256))
    real_get = storage_svc.get_object_bytes
    _, _, _, original_object_key = await _row(database_engine, created["id"])

    async def swap_then_get(key):
        data = await real_get(key)
        # Simulate the replace landing mid-render: job already read the row.
        async with database_engine.begin() as conn:
            await conn.execute(
                text("UPDATE maps SET object_key = :k WHERE id = :i"),
                {
                    "k": f"worlds/{world['id']}/maps/{created['id']}/deadbeef/original.png",
                    "i": created["id"],
                },
            )
        return data

    monkeypatch.setattr("app.worker.storage.get_object_bytes", swap_then_get)
    await process_map_image(_ctx(database_engine), created["id"])
    status, render_key, thumb_key, object_key = await _row(database_engine, created["id"])
    # Success UPDATE guarded on the OLD key finds rowcount 0 → nothing stamped.
    # A rendition WOULD have been produced (1000x400 > 256px) if guard didn't stop it.
    assert status == "pending"
    assert render_key is None and thumb_key is None
    assert object_key.endswith("/deadbeef/original.png")  # the swap really landed

    # The job still rendered against the OLD object_key it read before the
    # swap and uploaded render.webp + thumb.jpg under that rev's base — since
    # the guarded UPDATE above matched 0 rows, nothing in the DB names those
    # objects anymore. They must not be left behind as unreferenced garbage.
    stale_base = original_object_key.rsplit("/", 1)[0]
    for stale_key in (f"{stale_base}/render.webp", f"{stale_base}/thumb.jpg"):
        with pytest.raises(ClientError):
            await storage_svc.get_object_bytes(stale_key)
