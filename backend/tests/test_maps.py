import asyncio
import io
import re

import pytest
from botocore.exceptions import ClientError
from PIL import Image
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings, get_settings
from app.main import create_app
from app.services import storage
from app.services.jobs import get_enqueuer
from app.worker import process_map_image
from tests.conftest import CSRF_HEADER, app_client, rows_held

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


def _during_the_next_upload(monkeypatch, step) -> None:
    """Runs `step` while storage takes in the next file: after the request has
    been checked, and before it's committed."""
    put_object = storage.put_object

    async def step_then_put(*args):
        monkeypatch.setattr(storage, "put_object", put_object)
        await step()
        await put_object(*args)

    monkeypatch.setattr(storage, "put_object", step_then_put)


async def _delete_as_another_change_commits(database_engine, client, url, change, **params):
    """Sends the DELETE while `change` still holds the row it touched, so the
    request has to wait for it, then commits."""
    async with rows_held(database_engine, change, **params) as until_waiting:
        request = asyncio.create_task(client.delete(url))
        await until_waiting(1)
    return await request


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


async def _replace(client, world, map_id, **png):
    return await client.post(
        f"/api/worlds/{world['id']}/maps/{map_id}/image",
        files={"file": ("new.png", _png(**png), "image/png")},
    )


async def test_replacing_a_map_image_just_as_the_worker_finishes_the_old_one(
    maps_env, database_engine, monkeypatch
):
    client, _, world = maps_env
    monkeypatch.setattr("app.worker.get_settings", lambda: Settings(map_render_max_px=256))
    map_id = (await _upload_map(client, world, data=_png(size=(1000, 400)))).json()["id"]
    query = text("SELECT object_key, render_key, thumb_key FROM maps WHERE id = :i")
    old_keys = []

    async def finish_the_old_one():
        ctx = {"sessionmaker": async_sessionmaker(database_engine, expire_on_commit=False)}
        await process_map_image(ctx, map_id)
        async with database_engine.connect() as conn:
            old_keys.extend((await conn.execute(query, {"i": map_id})).one())
        assert all(old_keys)

    _during_the_next_upload(monkeypatch, finish_the_old_one)
    resp = await _replace(client, world, map_id)
    assert (resp.status_code, resp.json()["image_status"]) == (200, "pending"), resp.text
    async with database_engine.connect() as conn:
        object_key, *made_by_worker = (await conn.execute(query, {"i": map_id})).one()
    assert object_key not in old_keys
    assert made_by_worker == [None, None]
    for key in old_keys:
        with pytest.raises(ClientError):
            await storage.get_object_bytes(key)


async def test_replacing_the_image_of_a_map_deleted_meanwhile(maps_env, monkeypatch):
    client, _, world = maps_env
    map_id = (await _upload_map(client, world)).json()["id"]
    map_url = f"/api/worlds/{world['id']}/maps/{map_id}"
    put_object, stored = storage.put_object, []

    async def delete_then_put(key, *args):
        assert (await client.delete(map_url)).status_code == 204
        await put_object(key, *args)
        stored.append(key)

    monkeypatch.setattr(storage, "put_object", delete_then_put)
    assert (await _replace(client, world, map_id)).status_code == 404
    with pytest.raises(ClientError):
        await storage.get_object_bytes(stored[0])


async def test_a_map_can_be_edited_while_its_new_image_is_stored(maps_env, monkeypatch):
    client, _, world = maps_env
    map_id = (await _upload_map(client, world)).json()["id"]
    map_url = f"/api/worlds/{world['id']}/maps/{map_id}"

    async def edit():
        async with asyncio.timeout(5):
            pin = {"kind": "pin", "geometry": {"x": 0.5, "y": 0.5}, "label": "Here"}
            assert (await client.post(f"{map_url}/features", json=pin)).status_code == 201
            assert (await client.patch(map_url, json={"name": "Shore"})).status_code == 200

    _during_the_next_upload(monkeypatch, edit)
    resp = await _replace(client, world, map_id)
    assert (resp.status_code, resp.json()["name"]) == (200, "Shore"), resp.text


async def test_deleting_a_map_just_as_its_image_changes(maps_env, database_engine):
    client, _, world = maps_env
    map_id = (await _upload_map(client, world)).json()["id"]
    new_key = f"worlds/{world['id']}/maps/{map_id}/next/original.png"
    await storage.put_object(new_key, _png(), "image/png")
    resp = await _delete_as_another_change_commits(
        database_engine,
        client,
        f"/api/worlds/{world['id']}/maps/{map_id}",
        "UPDATE maps SET object_key = :key WHERE id = :i",
        key=new_key,
        i=map_id,
    )
    assert resp.status_code == 204
    with pytest.raises(ClientError):
        await storage.get_object_bytes(new_key)


async def test_deleting_a_map_that_disappears_meanwhile(maps_env, database_engine):
    client, _, world = maps_env
    map_id = (await _upload_map(client, world)).json()["id"]
    resp = await _delete_as_another_change_commits(
        database_engine,
        client,
        f"/api/worlds/{world['id']}/maps/{map_id}",
        "DELETE FROM maps WHERE id = :i",
        i=map_id,
    )
    assert resp.status_code == 404, resp.text


async def test_deleting_two_maps_that_link_to_each_other_at_once(maps_env):
    client, _, world = maps_env
    maps_url = f"/api/worlds/{world['id']}/maps"
    for _ in range(5):  # how two requests interleave is up to chance
        urls = [f"{maps_url}/{(await _upload_map(client, world)).json()['id']}" for _ in range(2)]
        for url, other in (urls, urls[::-1]):
            pin = {
                "kind": "pin",
                "geometry": {"x": 0.5, "y": 0.5},
                "label": "There",
                "target_map_id": other.rsplit("/", 1)[1],
            }
            assert (await client.post(f"{url}/features", json=pin)).status_code == 201
        deleted = await asyncio.gather(*(client.delete(url) for url in urls))
        assert [resp.status_code for resp in deleted] == [204, 204]


async def test_deleting_a_map_and_an_entity_on_it_at_once(maps_env, database_engine):
    client, _, world = maps_env
    base = f"/api/worlds/{world['id']}"
    coast, inland = [(await _upload_map(client, world)).json()["id"] for _ in range(2)]
    types = (await client.get(f"{base}/entities/types")).json()
    port = {"entity_type_id": types[0]["id"], "name": "Port"}
    port_id = (await client.post(f"{base}/entities", json=port)).json()["id"]

    async def pin(map_id: str, **what) -> str:
        shape = {"kind": "pin", "geometry": {"x": 0.5, "y": 0.5}, **what}
        resp = await client.post(f"{base}/maps/{map_id}/features", json=shape)
        assert resp.status_code == 201, resp.text
        return resp.json()["id"]

    # The map changes the entity's second shape and then deletes its first, but
    # waits for the label in between. The entity deletes them in their order.
    label = await pin(coast, label="Reef")
    await pin(coast, entity_id=port_id)
    await pin(inland, entity_id=port_id, target_map_id=coast)

    held = "SELECT 1 FROM map_features WHERE id = :id FOR UPDATE"
    async with rows_held(database_engine, held, id=label) as until_waiting:
        deleting_map = asyncio.create_task(client.delete(f"{base}/maps/{coast}"))
        await until_waiting(1)
        deleting_entity = asyncio.create_task(client.delete(f"{base}/entities/{port_id}"))
        await until_waiting(2)

    assert (await deleting_map).status_code == 204
    assert (await deleting_entity).status_code == 204


async def test_deleting_a_map_of_a_world_deleted_meanwhile(maps_env, database_engine):
    client, _, world = maps_env
    map_id = (await _upload_map(client, world)).json()["id"]
    resp = await _delete_as_another_change_commits(
        database_engine,
        client,
        f"/api/worlds/{world['id']}/maps/{map_id}",
        "DELETE FROM worlds WHERE id = :i",
        i=world["id"],
    )
    assert resp.status_code == 404, resp.text


async def test_a_map_has_another_version_whenever_its_image_changes(
    maps_env, database_engine, anon
):
    client, _, world = maps_env
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    ctx = {"sessionmaker": async_sessionmaker(database_engine, expire_on_commit=False)}

    async def shown() -> str:
        """Its version, the same wherever it's read."""
        versions = set()
        for reader, base in ((client, f"worlds/{world['id']}"), (anon, f"public/{world['slug']}")):
            versions.add((await reader.get(f"/api/{base}/maps/{map_id}")).json()["image_version"])
            versions.update(
                m["image_version"] for m in (await reader.get(f"/api/{base}/maps")).json()
            )
        [version] = versions
        return version

    created = (await _upload_map(client, world)).json()
    map_id = created["id"]
    seen = [created["image_version"]]
    assert re.fullmatch("[0-9a-f]{8}", seen[0])
    assert await shown() == seen[0]
    await process_map_image(ctx, map_id)
    seen.append(await shown())
    renamed = await client.patch(f"/api/worlds/{world['id']}/maps/{map_id}", json={"name": "B"})
    assert renamed.json()["image_version"] == seen[-1]  # still the same picture
    seen.append((await _replace(client, world, map_id)).json()["image_version"])
    await process_map_image(ctx, map_id)
    seen.append(await shown())
    assert len(set(seen)) == 4


async def test_map_images_are_checked_for_a_newer_one_each_time(maps_env, database_engine, anon):
    client, _, world = maps_env
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    map_id = (await _upload_map(client, world)).json()["id"]
    ctx = {"sessionmaker": async_sessionmaker(database_engine, expire_on_commit=False)}
    await process_map_image(ctx, map_id)
    private, public = f"/api/worlds/{world['id']}/maps", f"/api/public/{world['slug']}/maps"
    for reader, url in (
        (client, f"{private}/{map_id}/render"),
        (client, f"{private}/{map_id}/thumb"),
        (client, f"{private}/{map_id}/file"),
        (anon, f"{public}/{map_id}/render"),
        (anon, f"{public}/{map_id}/thumb"),
    ):
        first = await reader.get(url)
        same = await reader.get(url, headers={"If-None-Match": first.headers["etag"]})
        assert (first.status_code, same.status_code) == (200, 304), url
        for resp in (first, same):
            assert resp.headers["cache-control"] == "private, no-cache", url


async def test_maps_role_matrix(maps_env, bob, grant_role):
    client, _, world = maps_env
    bob_client, bob_user = bob
    # Non-member: world existence is private → 404
    assert (await bob_client.get(f"/api/worlds/{world['id']}/maps")).status_code == 404
    await grant_role(world["id"], bob_user["id"], "viewer")
    assert (await bob_client.get(f"/api/worlds/{world['id']}/maps")).status_code == 200
    resp = await _upload_map(bob_client, world)
    assert resp.status_code == 403  # viewer can't upload
