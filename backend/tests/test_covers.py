"""World cover upload/replace/delete/serve — mirrors tests/test_maps.py.

The cover lives on the world row (three nullable columns), so 'upload' and
'replace' are the same POST; the worker task is exercised in
tests/test_cover_worker.py."""

import pytest
from botocore.exceptions import ClientError
from sqlalchemy import text

from app.core.config import Settings, get_settings
from app.main import create_app
from app.services import storage
from app.services.jobs import get_enqueuer
from tests.conftest import CSRF_HEADER, app_client
from tests.test_maps import _gif, _png, maps_env  # noqa: F401  (fixture + helpers reuse)

ANA = {"email": "ana@example.com", "password": "correct horse battery", "display_name": "Ana"}


async def _upload_cover(
    client,
    world,
    data=None,
    content_type="image/png",
    filename="cover.png",
):
    return await client.post(
        f"/api/worlds/{world['id']}/cover",
        files={"file": (filename, data if data is not None else _png(), content_type)},
    )


async def _cover_key(database_engine, world_id):
    async with database_engine.connect() as conn:
        return (
            await conn.execute(
                text("SELECT cover_object_key FROM worlds WHERE id = :i"), {"i": world_id}
            )
        ).scalar_one()


async def test_upload_cover_sets_pending_and_enqueues(maps_env):  # noqa: F811
    client, jobs, world = maps_env
    resp = await _upload_cover(client, world)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["cover_status"] == "pending"
    assert jobs == [("process_cover_image", world["id"])]


async def test_upload_cover_rejects_gif(maps_env):  # noqa: F811
    client, _, world = maps_env
    resp = await _upload_cover(client, world, data=_gif(), content_type="image/gif")
    assert resp.status_code == 415


async def test_upload_cover_rejects_spoofed_type(maps_env):  # noqa: F811
    client, _, world = maps_env
    resp = await _upload_cover(client, world, data=_png(), content_type="image/jpeg")
    assert resp.status_code == 422


async def test_upload_cover_size_and_dimension_caps(database_engine):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(map_max_bytes=1024, map_max_px=64)

    async def record(job_name, *args):
        return True

    app.dependency_overrides[get_enqueuer] = lambda: record
    async with app_client(headers=CSRF_HEADER, app=app) as client:
        assert (await client.post("/api/auth/register", json=ANA)).status_code == 201
        world = (await client.post("/api/worlds", json={"name": "Aria"})).json()
        big = await _upload_cover(client, world, data=_png(size=(400, 400)))
        assert big.status_code == 413  # a 400x400 PNG easily beats 1 KiB
        app.dependency_overrides[get_settings] = lambda: Settings(map_max_px=64)
        too_wide = await _upload_cover(client, world, data=_png(size=(128, 8)))
        assert too_wide.status_code == 422  # per-side dimension guard


async def test_cover_serve_file_and_etag(maps_env):  # noqa: F811
    client, _, world = maps_env
    await _upload_cover(client, world)
    url = f"/api/worlds/{world['id']}/cover"
    first = await client.get(url)
    assert first.status_code == 200
    assert first.headers["content-type"] == "image/png"
    etag = first.headers["etag"]
    cached = await client.get(url, headers={"If-None-Match": etag})
    assert cached.status_code == 304
    # thumb 404s until the worker has run
    assert (await client.get(f"{url}/thumb")).status_code == 404


async def test_get_cover_404_when_absent(maps_env):  # noqa: F811
    client, _, world = maps_env
    assert (await client.get(f"/api/worlds/{world['id']}/cover")).status_code == 404
    assert (await client.get(f"/api/worlds/{world['id']}/cover/thumb")).status_code == 404


async def test_replace_cover_revs_key_and_reenqueues(maps_env, database_engine):  # noqa: F811
    client, jobs, world = maps_env
    await _upload_cover(client, world)
    old_key = await _cover_key(database_engine, world["id"])
    resp = await _upload_cover(client, world, data=_png(size=(500, 500)))
    assert resp.status_code == 200
    assert resp.json()["cover_status"] == "pending"
    new_key = await _cover_key(database_engine, world["id"])
    assert new_key != old_key  # rev segment changed — ETag stays truthful
    assert jobs == [
        ("process_cover_image", world["id"]),
        ("process_cover_image", world["id"]),
    ]


async def test_delete_cover_clears_fields_and_objects(maps_env, database_engine):  # noqa: F811
    client, _, world = maps_env
    await _upload_cover(client, world)
    object_key = await _cover_key(database_engine, world["id"])
    assert await storage.get_object_bytes(object_key)  # object landed
    resp = await client.delete(f"/api/worlds/{world['id']}/cover")
    assert resp.status_code == 204
    # Row fields cleared: GET now 404s and WorldOut reports no cover.
    assert (await client.get(f"/api/worlds/{world['id']}/cover")).status_code == 404
    assert (await client.get(f"/api/worlds/{world['id']}")).json()["cover_status"] is None
    # Object removed from storage AFTER the commit.
    with pytest.raises(ClientError):
        await storage.get_object_bytes(object_key)


async def test_delete_cover_404_when_absent(maps_env):  # noqa: F811
    client, _, world = maps_env
    assert (await client.delete(f"/api/worlds/{world['id']}/cover")).status_code == 404


async def test_cover_role_matrix(maps_env, bob, grant_role):  # noqa: F811
    client, _, world = maps_env
    bob_client, bob_user = bob
    # Non-member: world existence is private → 404
    assert (await _upload_cover(bob_client, world)).status_code == 404
    assert (await bob_client.delete(f"/api/worlds/{world['id']}/cover")).status_code == 404
    await grant_role(world["id"], bob_user["id"], "viewer")
    # Viewer can read the world but cannot mutate the cover.
    assert (await bob_client.get(f"/api/worlds/{world['id']}")).status_code == 200
    assert (await _upload_cover(bob_client, world)).status_code == 403
    assert (await bob_client.delete(f"/api/worlds/{world['id']}/cover")).status_code == 403
