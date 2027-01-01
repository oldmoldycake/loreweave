"""World cover upload/replace/delete/serve — mirrors tests/test_maps.py.

The cover lives on the world row (three nullable columns), so 'upload' and
'replace' are the same POST; the worker task is exercised in
tests/test_cover_worker.py."""

import pytest
from botocore.exceptions import ClientError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings, get_settings
from app.main import create_app
from app.services import storage
from app.services.jobs import get_enqueuer
from app.worker import process_cover_image
from tests.conftest import CSRF_HEADER, app_client
from tests.test_maps import (  # noqa: F401  (fixture + helpers reuse)
    _delete_as_another_change_commits,
    _during_the_next_upload,
    _gif,
    _png,
    maps_env,
)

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


async def test_replacing_a_cover_just_as_the_worker_finishes_the_old_one(
    maps_env,  # noqa: F811
    database_engine,
    monkeypatch,
):
    client, _, world = maps_env
    await _upload_cover(client, world)
    query = text("SELECT cover_object_key, cover_thumb_key FROM worlds WHERE id = :i")
    old_keys = []

    async def finish_the_old_one():
        ctx = {"sessionmaker": async_sessionmaker(database_engine, expire_on_commit=False)}
        await process_cover_image(ctx, world["id"])
        async with database_engine.connect() as conn:
            old_keys.extend((await conn.execute(query, {"i": world["id"]})).one())
        assert all(old_keys)

    _during_the_next_upload(monkeypatch, finish_the_old_one)
    resp = await _upload_cover(client, world)
    assert (resp.status_code, resp.json()["cover_status"]) == (200, "pending"), resp.text
    async with database_engine.connect() as conn:
        object_key, thumb_key = (await conn.execute(query, {"i": world["id"]})).one()
    assert object_key not in old_keys
    assert thumb_key is None
    for key in old_keys:
        with pytest.raises(ClientError):
            await storage.get_object_bytes(key)


async def test_a_cover_for_a_world_deleted_meanwhile(maps_env, monkeypatch):  # noqa: F811
    client, _, world = maps_env
    put_object, stored = storage.put_object, []

    async def delete_then_put(key, *args):
        assert (await client.delete(f"/api/worlds/{world['id']}")).status_code == 204
        await put_object(key, *args)
        stored.append(key)

    monkeypatch.setattr(storage, "put_object", delete_then_put)
    assert (await _upload_cover(client, world)).status_code == 404
    with pytest.raises(ClientError):
        await storage.get_object_bytes(stored[0])


async def test_a_world_has_another_version_whenever_its_cover_changes(
    maps_env,  # noqa: F811
    database_engine,
    anon,
):
    client, _, world = maps_env
    url = f"/api/worlds/{world['id']}"
    await client.patch(url, json={"published": True})
    ctx = {"sessionmaker": async_sessionmaker(database_engine, expire_on_commit=False)}

    async def shown() -> str | None:
        """Its version, the same wherever it's read."""
        [version] = {
            (await client.get(url)).json()["cover_version"],
            (await client.get("/api/worlds")).json()[0]["cover_version"],
            (await anon.get(f"/api/public/{world['slug']}")).json()["cover_version"],
        }
        return version

    assert await shown() is None
    seen = [(await _upload_cover(client, world)).json()["cover_version"]]
    assert await shown() == seen[0]
    await process_cover_image(ctx, world["id"])
    seen.append(await shown())
    renamed = await client.patch(url, json={"name": "Bersee"})
    assert renamed.json()["cover_version"] == seen[-1]  # still the same picture
    seen.append((await _upload_cover(client, world)).json()["cover_version"])
    await process_cover_image(ctx, world["id"])
    seen.append(await shown())
    assert len({*seen, None}) == 5
    await client.delete(f"{url}/cover")
    assert await shown() is None


async def test_covers_are_checked_for_a_newer_one_each_time(
    maps_env,  # noqa: F811
    database_engine,
    anon,
):
    client, _, world = maps_env
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    await _upload_cover(client, world)
    ctx = {"sessionmaker": async_sessionmaker(database_engine, expire_on_commit=False)}
    await process_cover_image(ctx, world["id"])
    private, public = f"/api/worlds/{world['id']}/cover", f"/api/public/{world['slug']}/cover"
    for reader, url in (
        (client, private),
        (client, f"{private}/thumb"),
        (anon, public),
        (anon, f"{public}/thumb"),
    ):
        first = await reader.get(url)
        same = await reader.get(url, headers={"If-None-Match": first.headers["etag"]})
        assert (first.status_code, same.status_code) == (200, 304), url
        for resp in (first, same):
            assert resp.headers["cache-control"] == "private, no-cache", url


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


async def test_deleting_a_cover_just_as_it_changes(maps_env, database_engine):  # noqa: F811
    client, _, world = maps_env
    await _upload_cover(client, world)
    new_key = f"worlds/{world['id']}/cover/next/original.png"
    await storage.put_object(new_key, _png(), "image/png")
    resp = await _delete_as_another_change_commits(
        database_engine,
        client,
        f"/api/worlds/{world['id']}/cover",
        "UPDATE worlds SET cover_object_key = :key WHERE id = :i",
        key=new_key,
        i=world["id"],
    )
    assert resp.status_code == 204
    with pytest.raises(ClientError):
        await storage.get_object_bytes(new_key)


async def test_deleting_the_cover_of_a_world_deleted_meanwhile(
    maps_env,  # noqa: F811
    database_engine,
):
    client, _, world = maps_env
    await _upload_cover(client, world)
    resp = await _delete_as_another_change_commits(
        database_engine,
        client,
        f"/api/worlds/{world['id']}/cover",
        "DELETE FROM worlds WHERE id = :i",
        i=world["id"],
    )
    assert resp.status_code == 404, resp.text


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
