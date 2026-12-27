"""process_cover_image tested by DIRECT call with the test engine's
sessionmaker (same pattern as test_map_worker.py) — no Redis, real object storage."""

import io
import uuid

import pytest
from PIL import Image
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.services import storage
from app.worker import process_cover_image
from tests.test_covers import _cover_key, _upload_cover
from tests.test_maps import _png, maps_env  # noqa: F401  (fixture reuse)


async def _row(database_engine, world_id):
    async with database_engine.connect() as conn:
        return (
            await conn.execute(
                text(
                    "SELECT cover_status, cover_thumb_key, cover_object_key"
                    " FROM worlds WHERE id = :i"
                ),
                {"i": world_id},
            )
        ).one()


def _ctx(database_engine):
    return {"sessionmaker": async_sessionmaker(database_engine, expire_on_commit=False)}


async def test_cover_worker_renders_thumb(maps_env, database_engine):  # noqa: F811
    client, _, world = maps_env
    await _upload_cover(client, world, data=_png(size=(800, 300)))
    await process_cover_image(_ctx(database_engine), world["id"])
    status, thumb_key, _ = await _row(database_engine, world["id"])
    assert status == "ready"
    assert thumb_key is not None and thumb_key.endswith("/thumb.jpg")
    thumb = Image.open(io.BytesIO(await storage.get_object_bytes(thumb_key)))
    assert max(thumb.size) <= 512


async def test_cover_missing_original_lands_failed(maps_env, database_engine):  # noqa: F811
    client, _, world = maps_env
    await _upload_cover(client, world)
    object_key = await _cover_key(database_engine, world["id"])
    await storage.delete_object(object_key)
    await process_cover_image(_ctx(database_engine), world["id"])
    status, _, _ = await _row(database_engine, world["id"])
    assert status == "failed"


async def test_deleted_world_is_a_noop(database_engine):
    await process_cover_image(_ctx(database_engine), str(uuid.uuid4()))  # must not raise


async def test_cover_stale_rev_guard(maps_env, database_engine, monkeypatch):  # noqa: F811
    """A concurrent cover replacement swaps cover_object_key while the job
    renders: the job's thumb describes the OLD image and must NOT be stamped —
    and the thumb it already uploaded for that stale rev, now referenced by
    nothing, must be cleaned back out of the bucket."""
    from botocore.exceptions import ClientError

    from app.services import storage as storage_svc

    client, _, world = maps_env
    await _upload_cover(client, world, data=_png(size=(800, 300)))
    real_get = storage_svc.get_object_bytes
    original_object_key = await _cover_key(database_engine, world["id"])

    async def swap_then_get(key):
        data = await real_get(key)
        # Simulate the replace landing mid-render: job already read the row.
        async with database_engine.begin() as conn:
            await conn.execute(
                text("UPDATE worlds SET cover_object_key = :k WHERE id = :i"),
                {
                    "k": f"worlds/{world['id']}/cover/deadbeef/original.png",
                    "i": world["id"],
                },
            )
        return data

    monkeypatch.setattr("app.worker.storage.get_object_bytes", swap_then_get)
    await process_cover_image(_ctx(database_engine), world["id"])
    status, thumb_key, object_key = await _row(database_engine, world["id"])
    # Success UPDATE guarded on the OLD key finds rowcount 0 → nothing stamped.
    assert status == "pending"
    assert thumb_key is None
    assert object_key.endswith("/deadbeef/original.png")  # the swap really landed

    # The thumb it uploaded under the OLD rev's base is now named by nothing
    # in the DB and must not be left behind as unreferenced garbage.
    stale_thumb = f"{original_object_key.rsplit('/', 1)[0]}/thumb.jpg"
    with pytest.raises(ClientError):
        await storage_svc.get_object_bytes(stale_thumb)
