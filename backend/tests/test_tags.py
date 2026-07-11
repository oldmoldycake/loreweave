import uuid as uuidlib

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from tests.conftest import TEST_DATABASE_URL

ANA_USER = {
    "email": "ana@example.com",
    "password": "correct horse battery",
    "display_name": "Ana",
}


# TODO(merge): move to conftest (Task 2 adds the shared version)
@pytest.fixture
async def world(client):
    resp = await client.post("/api/auth/register", json=ANA_USER)
    assert resp.status_code == 201
    resp = await client.post("/api/worlds", json={"name": "Aria"})
    assert resp.status_code == 201
    return resp.json()


# TODO(merge): replace with the API-based _person helper once Task 2 lands
async def _person(client: httpx.AsyncClient, world: dict, name: str) -> dict:
    engine = create_async_engine(TEST_DATABASE_URL)
    eid = str(uuidlib.uuid4())
    async with engine.begin() as conn:
        type_id = (
            await conn.execute(
                text("SELECT id FROM entity_types WHERE world_id = :w AND key = 'person'"),
                {"w": world["id"]},
            )
        ).scalar_one()
        await conn.execute(
            text(
                "INSERT INTO entities (id, world_id, entity_type_id, name, slug, summary,"
                " body, dev_notes, created_at, updated_at) VALUES (:id, :w, :t, :n,"
                " :slug, '', '', '', now(), now())"
            ),
            {"id": eid, "w": world["id"], "t": type_id, "n": name,
             "slug": name.lower().replace(" ", "-") + "-" + eid[:8]},
        )
    await engine.dispose()
    return {"id": eid, "name": name}


async def test_create_tag_normalizes_name(client, world) -> None:
    resp = await client.post(f"/api/worlds/{world['id']}/tags", json={"name": "#Magic User"})
    assert resp.status_code == 201
    assert resp.json()["name"] == "magic-user"


async def test_duplicate_tag_conflict(client, world) -> None:
    await client.post(f"/api/worlds/{world['id']}/tags", json={"name": "dead"})
    resp = await client.post(f"/api/worlds/{world['id']}/tags", json={"name": "#DEAD"})
    assert resp.status_code == 409


async def test_set_entity_tags_creates_and_replaces(client, world) -> None:
    frodo = await _person(client, world, "Frodo")

    resp = await client.put(
        f"/api/worlds/{world['id']}/entities/{frodo['id']}/tags",
        json={"names": ["dead", "#Magic User"]},
    )
    assert resp.status_code == 200
    assert sorted(t["name"] for t in resp.json()) == ["dead", "magic-user"]

    # Replacing the set drops 'dead'.
    resp = await client.put(
        f"/api/worlds/{world['id']}/entities/{frodo['id']}/tags",
        json={"names": ["magic-user", "incomplete"]},
    )
    assert sorted(t["name"] for t in resp.json()) == ["incomplete", "magic-user"]

    # TODO(merge): also assert via GET /entities/{id} once Task 2 lands


async def test_list_tags_with_counts(client, world) -> None:
    frodo = await _person(client, world, "Frodo")
    sam = await _person(client, world, "Sam")
    for eid in (frodo["id"], sam["id"]):
        await client.put(
            f"/api/worlds/{world['id']}/entities/{eid}/tags", json={"names": ["hobbit"]}
        )

    tags = (await client.get(f"/api/worlds/{world['id']}/tags")).json()
    hobbit = next(t for t in tags if t["name"] == "hobbit")
    assert hobbit["entity_count"] == 2


@pytest.mark.skip(reason="TODO(merge): needs Task 2 list_entities tag filter")
async def test_filter_entities_by_tags_is_and(client, world) -> None:
    frodo = await _person(client, world, "Frodo")
    sam = await _person(client, world, "Sam")
    await client.put(
        f"/api/worlds/{world['id']}/entities/{frodo['id']}/tags",
        json={"names": ["hobbit", "ring-bearer"]},
    )
    await client.put(
        f"/api/worlds/{world['id']}/entities/{sam['id']}/tags", json={"names": ["hobbit"]}
    )

    page = (
        await client.get(f"/api/worlds/{world['id']}/entities?tag=hobbit&tag=ring-bearer")
    ).json()
    assert [e["name"] for e in page["items"]] == ["Frodo"]


async def test_delete_tag_detaches_from_entities(client, world) -> None:
    frodo = await _person(client, world, "Frodo")
    await client.put(
        f"/api/worlds/{world['id']}/entities/{frodo['id']}/tags", json={"names": ["dead"]}
    )
    tags = (await client.get(f"/api/worlds/{world['id']}/tags")).json()
    assert len(tags) == 1
    resp = await client.delete(f"/api/worlds/{world['id']}/tags/{tags[0]['id']}")
    assert resp.status_code == 204

    # TODO(merge): also assert via GET /entities/{id} once Task 2 lands
    tags_after = (await client.get(f"/api/worlds/{world['id']}/tags")).json()
    assert len(tags_after) == 0


async def test_tags_are_world_scoped(client, world) -> None:
    await client.post(f"/api/worlds/{world['id']}/tags", json={"name": "dead"})
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    resp = await client.post(f"/api/worlds/{other['id']}/tags", json={"name": "dead"})
    assert resp.status_code == 201  # same name, different world → no conflict
