import uuid

import httpx
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.services import entities as entities_svc
from app.services import public as public_svc
from app.services.search import search_entities


def _sessionmaker(engine: AsyncEngine):
    return async_sessionmaker(engine, expire_on_commit=False)


async def _entity(client: httpx.AsyncClient, world: dict, name: str, **extra) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == "person")
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name, **extra},
    )
    assert resp.status_code == 201
    return resp.json()


async def test_world_publish_roundtrip(client, world) -> None:
    assert world["published"] is False
    resp = await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    assert resp.status_code == 200
    assert resp.json()["published"] is True


async def test_publish_requires_owner(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    resp = await bob_client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    assert resp.status_code == 403


async def test_world_patch_empty_body_is_editor_allowed(client, world, bob, grant_role) -> None:
    """The owner check applies only to the `published` field — an editor
    who touches nothing else must not be blocked at the route level."""
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    resp = await bob_client.patch(f"/api/worlds/{world['id']}", json={})
    assert resp.status_code == 200
    assert resp.json()["published"] is False


async def test_world_publish_explicit_null_rejected(client, world) -> None:
    resp = await client.patch(f"/api/worlds/{world['id']}", json={"published": None})
    assert resp.status_code == 422


async def test_entity_hide_roundtrip(client, world) -> None:
    e = await _entity(client, world, "Spoiler")
    assert e["hidden_from_public"] is False
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{e['id']}",
        json={"hidden_from_public": True},
    )
    assert resp.status_code == 200
    assert resp.json()["hidden_from_public"] is True


async def test_entity_hidden_from_public_explicit_null_rejected(client, world) -> None:
    e = await _entity(client, world, "Spoiler")
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{e['id']}",
        json={"hidden_from_public": None},
    )
    assert resp.status_code == 422


async def test_batch_hide(client, world) -> None:
    a = await _entity(client, world, "Alpha")
    b = await _entity(client, world, "Beta")
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities/batch",
        json={
            "entity_ids": [a["id"], b["id"]],
            "operation": "set_hidden_from_public",
            "value": True,
        },
    )
    assert resp.status_code == 200
    for eid in (a["id"], b["id"]):
        got = (await client.get(f"/api/worlds/{world['id']}/entities/{eid}")).json()
        assert got["hidden_from_public"] is True


async def test_get_published_world_gates_on_flag(client, world, database_engine) -> None:
    maker = _sessionmaker(database_engine)
    async with maker() as db:
        assert await public_svc.get_published_world(db, world["slug"]) is None
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    async with maker() as db:
        found = await public_svc.get_published_world(db, world["slug"])
        assert found is not None and str(found.id) == world["id"]


async def test_public_only_filters_hidden(client, world, database_engine) -> None:
    visible = await _entity(client, world, "Village")
    hidden = await _entity(client, world, "Secret Lair")
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{hidden['id']}",
        json={"hidden_from_public": True},
    )
    maker = _sessionmaker(database_engine)
    async with maker() as db:
        items, total = await entities_svc.list_entities(
            db,
            uuid.UUID(world["id"]),
            type_key=None,
            tag_names=[],
            limit=50,
            offset=0,
            public_only=True,
        )
        assert [e.name for e in items] == ["Village"] and total == 1
        assert (
            await entities_svc.get_entity_by_slug(
                db, uuid.UUID(world["id"]), hidden["slug"], public_only=True
            )
            is None
        )
        assert (
            await entities_svc.get_entity_by_slug(
                db, uuid.UUID(world["id"]), visible["slug"], public_only=True
            )
            is not None
        )
        rows = await search_entities(db, uuid.UUID(world["id"]), "secret", public_only=True)
        assert rows == []
