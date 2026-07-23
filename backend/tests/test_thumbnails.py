import io
import uuid

import httpx
import pytest
from PIL import Image
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.services import storage
from app.worker import generate_thumbnail


def _image_bytes(mode: str, size, fmt: str) -> bytes:
    color = (10, 200, 30, 128) if mode == "RGBA" else (10, 200, 30)
    buf = io.BytesIO()
    Image.new(mode, size, color).save(buf, format=fmt)
    return buf.getvalue()


@pytest.fixture
async def media_env(jobs_recording_client):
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
    world: dict,
    entity: dict,
    data: bytes,
    content_type: str,
    filename: str,
) -> dict:
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities/{entity['id']}/media",
        files={"file": (filename, data, content_type)},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _row(engine: AsyncEngine, media_id: str) -> tuple[str, str | None]:
    async with engine.connect() as conn:
        return (
            await conn.execute(
                text("SELECT thumb_status, thumb_key FROM media WHERE id = :i"),
                {"i": media_id},
            )
        ).one()


def _ctx(engine: AsyncEngine) -> dict:
    return {"sessionmaker": async_sessionmaker(engine, expire_on_commit=False)}


async def test_thumbnail_jpeg_for_opaque_and_512_cap(media_env, database_engine) -> None:
    client, _, world, entity = media_env
    media = await _upload(
        client,
        world,
        entity,
        _image_bytes("RGB", (1200, 800), "PNG"),
        "image/png",
        "big.png",
    )
    await generate_thumbnail(_ctx(database_engine), media["id"])
    status, thumb_key = await _row(database_engine, media["id"])
    assert status == "ready"
    assert thumb_key == f"worlds/{world['id']}/media/{media['id']}/thumb.jpg"
    thumb = Image.open(io.BytesIO(await storage.get_object_bytes(thumb_key)))
    assert thumb.format == "JPEG"
    assert max(thumb.size) == 512  # longest side capped
    assert thumb.size[0] / thumb.size[1] == pytest.approx(1200 / 800, rel=0.02)


async def test_thumbnail_webp_preserves_alpha(media_env, database_engine) -> None:
    client, _, world, entity = media_env
    media = await _upload(
        client,
        world,
        entity,
        _image_bytes("RGBA", (64, 64), "PNG"),
        "image/png",
        "ghost.png",
    )
    await generate_thumbnail(_ctx(database_engine), media["id"])
    status, thumb_key = await _row(database_engine, media["id"])
    assert status == "ready"
    assert thumb_key.endswith("thumb.webp")
    thumb = Image.open(io.BytesIO(await storage.get_object_bytes(thumb_key)))
    assert thumb.format == "WEBP"
    # ...and the serving route now answers (Task 4 returned 404 pre-thumb).
    resp = await client.get(f"/api/worlds/{world['id']}/media/{media['id']}/thumb")
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "image/webp"


async def test_corrupt_original_marks_failed_not_raises(media_env, database_engine) -> None:
    client, _, world, entity = media_env
    media = await _upload(
        client,
        world,
        entity,
        _image_bytes("RGB", (32, 32), "PNG"),
        "image/png",
        "ok.png",
    )
    key = f"worlds/{world['id']}/media/{media['id']}/original.png"
    await storage.put_object(key, b"not an image anymore", "image/png")
    await generate_thumbnail(_ctx(database_engine), media["id"])  # must not raise
    status, thumb_key = await _row(database_engine, media["id"])
    assert status == "failed"
    assert thumb_key is None


async def test_deleted_media_is_a_silent_noop(database_engine) -> None:
    await generate_thumbnail(_ctx(database_engine), str(uuid.uuid4()))


async def test_stale_rev_guard_cleans_up_the_thumb_it_wrote(
    media_env, database_engine, monkeypatch
) -> None:
    """delete_media can race a still-rendering job: by the time the job
    reaches its guarded UPDATE, the row is gone, the UPDATE matches 0 rows,
    and the thumb it already uploaded is referenced by nothing — it must be
    cleaned back out of the bucket, not left as garbage."""
    from botocore.exceptions import ClientError

    client, _, world, entity = media_env
    media = await _upload(
        client,
        world,
        entity,
        _image_bytes("RGB", (1200, 800), "PNG"),
        "image/png",
        "big.png",
    )
    thumb_key = f"worlds/{world['id']}/media/{media['id']}/thumb.jpg"
    real_get = storage.get_object_bytes

    async def delete_then_get(key):
        data = await real_get(key)
        # Simulate delete_media landing mid-render: job already read the row.
        async with database_engine.begin() as conn:
            await conn.execute(text("DELETE FROM media WHERE id = :i"), {"i": media["id"]})
        return data

    monkeypatch.setattr("app.worker.storage.get_object_bytes", delete_then_get)
    await generate_thumbnail(_ctx(database_engine), media["id"])

    async with database_engine.connect() as conn:
        row = (
            await conn.execute(text("SELECT id FROM media WHERE id = :i"), {"i": media["id"]})
        ).first()
    # Guarded UPDATE (WHERE Media.id == :id) correctly matches 0 rows once
    # the row is gone — nothing gets resurrected.
    assert row is None

    with pytest.raises(ClientError):
        await storage.get_object_bytes(thumb_key)  # the stale thumb is gone too


@pytest.mark.worker
async def test_real_arq_worker_end_to_end(client, world, database_engine) -> None:
    """Gated: needs compose redis. `client` uses the REAL enqueuer, so the
    upload pushes an actual job; a burst worker drains it inline."""
    from arq.connections import RedisSettings
    from arq.worker import Worker

    from app.core.config import get_settings
    from app.worker import WorkerSettings, shutdown, startup

    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    entity = (
        await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": "Frodo"},
        )
    ).json()
    media = await _upload(
        client,
        world,
        entity,
        _image_bytes("RGB", (64, 64), "PNG"),
        "image/png",
        "real.png",
    )
    worker = Worker(
        # Mirror the production worker's full function set, not just
        # generate_thumbnail: this burst worker drains the *shared* Redis
        # queue, which also holds process_map_image/process_cover_image jobs
        # that other tests enqueued through the real enqueuer. Registering a
        # subset makes run_check() raise FailedJobs("function ... not found")
        # on those leftovers; their rows are truncated, so they no-op here.
        functions=WorkerSettings.functions,
        redis_settings=RedisSettings.from_dsn(get_settings().redis_url),
        on_startup=startup,
        on_shutdown=shutdown,
        burst=True,
        poll_delay=0.01,
    )
    try:
        assert await worker.run_check() >= 1  # raises FailedJobs on failure
    finally:
        await worker.close()
    status, thumb_key = await _row(database_engine, media["id"])
    assert status == "ready"
    assert thumb_key is not None
