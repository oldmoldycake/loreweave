"""Public world-cover serving + publish gating — mirrors tests/test_public_maps.py.

A published world's cover is public; an unpublished world's is not (the whole
public route family 404s). The cover's storage keys never appear in any public
payload."""

from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.worker import process_cover_image
from tests.test_covers import _upload_cover
from tests.test_maps import _png, maps_env  # noqa: F401  (fixture reuse)


async def _publish(client, world):
    resp = await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    assert resp.status_code == 200
    return resp.json()["slug"]


async def test_public_cover_requires_published_world(maps_env, anon):  # noqa: F811
    client, _, world = maps_env
    await _upload_cover(client, world)
    slug = world["slug"]
    # Unpublished: the world root and both cover routes are all invisible.
    for url in (
        f"/api/public/{slug}",
        f"/api/public/{slug}/cover",
        f"/api/public/{slug}/cover/thumb",
    ):
        assert (await anon.get(url)).status_code == 404, url


async def test_public_cover_served_when_published(maps_env, anon):  # noqa: F811
    client, _, world = maps_env
    await _upload_cover(client, world)
    slug = await _publish(client, world)
    # The world payload advertises the cover status (pending until worker runs).
    body = (await anon.get(f"/api/public/{slug}")).json()
    assert body["cover_status"] == "pending"
    # The original (hero) is streamable immediately, thumb only once ready.
    resp = await anon.get(f"/api/public/{slug}/cover")
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "image/png"
    assert (await anon.get(f"/api/public/{slug}/cover/thumb")).status_code == 404


async def test_public_cover_thumb_after_worker(maps_env, anon, database_engine):  # noqa: F811
    client, _, world = maps_env
    await _upload_cover(client, world, data=_png(size=(800, 300)))
    slug = await _publish(client, world)
    ctx = {"sessionmaker": async_sessionmaker(database_engine, expire_on_commit=False)}
    await process_cover_image(ctx, world["id"])
    assert (await anon.get(f"/api/public/{slug}")).json()["cover_status"] == "ready"
    resp = await anon.get(f"/api/public/{slug}/cover/thumb")
    assert resp.status_code == 200


async def test_unpublishing_closes_cover_routes(maps_env, anon):  # noqa: F811
    client, _, world = maps_env
    await _upload_cover(client, world)
    slug = await _publish(client, world)
    url = f"/api/public/{slug}/cover"
    assert (await anon.get(url)).status_code == 200
    assert (
        await client.patch(f"/api/worlds/{world['id']}", json={"published": False})
    ).status_code == 200
    assert (await anon.get(url)).status_code == 404


async def test_cover_storage_keys_never_leak_publicly(maps_env, anon, database_engine):  # noqa: F811
    """The public world payload advertises cover_status only — never the
    storage keys. A key path surviving into the body would expose the
    private object layout (and the {rev} an attacker could probe)."""
    client, _, world = maps_env
    await _upload_cover(client, world)
    slug = await _publish(client, world)
    async with database_engine.connect() as conn:
        object_key = (
            await conn.execute(
                text("SELECT cover_object_key FROM worlds WHERE id = :i"), {"i": world["id"]}
            )
        ).scalar_one()
    resp = await anon.get(f"/api/public/{slug}")
    assert "cover_object_key" not in resp.json()
    assert "cover_thumb_key" not in resp.json()
    assert object_key not in resp.text  # the raw storage path must not appear
