import io

import pytest
from PIL import Image

from app.core.config import Settings, get_settings
from app.main import create_app
from app.services.jobs import get_enqueuer
from tests.conftest import CSRF_HEADER, app_client

ANA = {"email": "ana@example.com", "password": "correct horse battery", "display_name": "Ana"}


def _png(size=(64, 48), color=(20, 90, 160)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return buf.getvalue()


def _gif() -> bytes:
    buf = io.BytesIO()
    Image.new("P", (16, 16)).save(buf, format="GIF")
    return buf.getvalue()


@pytest.fixture
async def maps_env(jobs_recording_client):
    """(client, recorded_jobs, world) — enqueue records, no Redis."""
    client, jobs = jobs_recording_client
    assert (await client.post("/api/auth/register", json=ANA)).status_code == 201
    world = (await client.post("/api/worlds", json={"name": "Aria"})).json()
    return client, jobs, world


async def _upload_map(
    client,
    world,
    data=None,
    name="The Sundered Coast",
    content_type="image/png",
    filename="coast.png",
):
    return await client.post(
        f"/api/worlds/{world['id']}/maps",
        files={"file": (filename, data if data is not None else _png(), content_type)},
        data={"name": name},
    )


async def test_upload_map_stamps_dimensions_and_enqueues(maps_env):
    client, jobs, world = maps_env
    resp = await _upload_map(client, world, data=_png(size=(200, 100)))
    assert resp.status_code == 201
    body = resp.json()
    assert body["width"] == 200 and body["height"] == 100
    assert body["image_status"] == "pending"
    assert jobs == [("process_map_image", body["id"])]


async def test_upload_map_rejects_gif(maps_env):
    client, _, world = maps_env
    resp = await _upload_map(client, world, data=_gif(), content_type="image/gif")
    assert resp.status_code == 415


async def test_upload_map_rejects_spoofed_type(maps_env):
    client, _, world = maps_env
    resp = await _upload_map(client, world, data=_png(), content_type="image/jpeg")
    assert resp.status_code == 422


async def test_upload_map_size_and_dimension_caps(database_engine):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(map_max_bytes=1024, map_max_px=64)

    async def record(job_name, *args):
        return True

    app.dependency_overrides[get_enqueuer] = lambda: record
    async with app_client(headers=CSRF_HEADER, app=app) as client:
        assert (await client.post("/api/auth/register", json=ANA)).status_code == 201
        world = (await client.post("/api/worlds", json={"name": "Aria"})).json()
        big_bytes = await _upload_map(client, world, data=_png(size=(400, 400)))
        assert big_bytes.status_code == 413  # a 400x400 PNG easily beats 1 KiB
        # Swap the override: roomy byte cap, tight dimension guard.
        app.dependency_overrides[get_settings] = lambda: Settings(map_max_px=64)
        too_wide = await _upload_map(client, world, data=_png(size=(128, 8)))
        assert too_wide.status_code == 422  # per-side dimension guard


async def test_list_get_patch_delete_map(maps_env):
    client, _, world = maps_env
    created = (await _upload_map(client, world)).json()
    listed = (await client.get(f"/api/worlds/{world['id']}/maps")).json()
    assert [m["id"] for m in listed] == [created["id"]]
    assert listed[0]["feature_count"] == 0
    got = await client.get(f"/api/worlds/{world['id']}/maps/{created['id']}")
    assert got.status_code == 200
    renamed = await client.patch(
        f"/api/worlds/{world['id']}/maps/{created['id']}", json={"name": "Coastline"}
    )
    assert renamed.json()["name"] == "Coastline"
    assert (
        await client.delete(f"/api/worlds/{world['id']}/maps/{created['id']}")
    ).status_code == 204
    assert (await client.get(f"/api/worlds/{world['id']}/maps")).json() == []


async def test_map_serve_file_and_etag(maps_env):
    client, _, world = maps_env
    created = (await _upload_map(client, world)).json()
    url = f"/api/worlds/{world['id']}/maps/{created['id']}/file"
    first = await client.get(url)
    assert first.status_code == 200
    assert first.headers["content-type"] == "image/png"
    etag = first.headers["etag"]
    cached = await client.get(url, headers={"If-None-Match": etag})
    assert cached.status_code == 304
    # render/thumb 404 until the worker has run
    assert (
        await client.get(f"/api/worlds/{world['id']}/maps/{created['id']}/render")
    ).status_code == 404
    assert (
        await client.get(f"/api/worlds/{world['id']}/maps/{created['id']}/thumb")
    ).status_code == 404


async def test_replace_map_image_revs_keys_and_reenqueues(maps_env, database_engine):
    from sqlalchemy import text

    client, jobs, world = maps_env
    created = (await _upload_map(client, world)).json()
    async with database_engine.connect() as conn:
        old_key = (
            await conn.execute(
                text("SELECT object_key FROM maps WHERE id = :i"), {"i": created["id"]}
            )
        ).scalar_one()
    resp = await client.post(
        f"/api/worlds/{world['id']}/maps/{created['id']}/image",
        files={"file": ("new.png", _png(size=(500, 500)), "image/png")},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["width"] == 500 and body["image_status"] == "pending"
    async with database_engine.connect() as conn:
        new_key = (
            await conn.execute(
                text("SELECT object_key FROM maps WHERE id = :i"), {"i": created["id"]}
            )
        ).scalar_one()
    assert new_key != old_key  # rev segment changed — ETag stays truthful
    assert jobs == [
        ("process_map_image", created["id"]),
        ("process_map_image", created["id"]),
    ]


async def test_maps_role_matrix(maps_env, bob, grant_role):
    client, _, world = maps_env
    bob_client, bob_user = bob
    # Non-member: world existence is private → 404
    assert (await bob_client.get(f"/api/worlds/{world['id']}/maps")).status_code == 404
    await grant_role(world["id"], bob_user["id"], "viewer")
    assert (await bob_client.get(f"/api/worlds/{world['id']}/maps")).status_code == 200
    resp = await _upload_map(bob_client, world)
    assert resp.status_code == 403  # viewer can't upload
