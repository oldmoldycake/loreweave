import asyncio
import uuid
from contextlib import asynccontextmanager

import httpx
import pytest
from sqlalchemy import text as sql_text

from tests.conftest import rows_held


async def _person(client: httpx.AsyncClient, world: dict, name: str) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == "person")
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name},
    )
    assert resp.status_code == 201
    return resp.json()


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

    detail = (await client.get(f"/api/worlds/{world['id']}/entities/{frodo['id']}")).json()
    assert sorted(t["name"] for t in detail["tags"]) == ["incomplete", "magic-user"]


async def test_list_tags_with_counts(client, world) -> None:
    frodo = await _person(client, world, "Frodo")
    sam = await _person(client, world, "Sam")
    for eid in (frodo["id"], sam["id"]):
        await client.put(
            f"/api/worlds/{world['id']}/entities/{eid}/tags", json={"names": ["hobbit"]}
        )

    tags = (await client.get(f"/api/worlds/{world['id']}/tags")).json()["items"]
    hobbit = next(t for t in tags if t["name"] == "hobbit")
    assert hobbit["entity_count"] == 2


async def test_list_tags_is_capped_and_paginated(client, world) -> None:
    """Tags are auto-created by batch add_tags (50/call), so the table
    inflates trivially. The default listing must be bounded and paged,
    not dump every tag in one unbounded response."""
    frodo = await _person(client, world, "Frodo")
    names = [f"tag-{i:03d}" for i in range(250)]
    for i in range(0, 250, 50):
        resp = await client.post(
            f"/api/worlds/{world['id']}/entities/batch",
            json={
                "operation": "add_tags",
                "entity_ids": [frodo["id"]],
                "tags": names[i : i + 50],
            },
        )
        assert resp.status_code == 200, resp.text

    default_page = (await client.get(f"/api/worlds/{world['id']}/tags")).json()
    assert default_page["total"] == 250
    assert len(default_page["items"]) == 50  # bounded default
    assert default_page["limit"] == 50
    assert default_page["offset"] == 0

    second_page = (await client.get(f"/api/worlds/{world['id']}/tags?limit=200&offset=50")).json()
    assert len(second_page["items"]) == 200
    assert second_page["total"] == 250
    # No overlap between the two pages.
    first_names = {t["name"] for t in default_page["items"]}
    second_names = {t["name"] for t in second_page["items"]}
    assert first_names.isdisjoint(second_names)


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
    tags = (await client.get(f"/api/worlds/{world['id']}/tags")).json()["items"]
    assert len(tags) == 1
    resp = await client.delete(f"/api/worlds/{world['id']}/tags/{tags[0]['id']}")
    assert resp.status_code == 204

    tags_after = (await client.get(f"/api/worlds/{world['id']}/tags")).json()["items"]
    assert len(tags_after) == 0
    detail = (await client.get(f"/api/worlds/{world['id']}/entities/{frodo['id']}")).json()
    assert detail["tags"] == []


async def test_tags_are_world_scoped(client, world) -> None:
    await client.post(f"/api/worlds/{world['id']}/tags", json={"name": "dead"})
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    resp = await client.post(f"/api/worlds/{other['id']}/tags", json={"name": "dead"})
    assert resp.status_code == 201  # same name, different world → no conflict


async def test_delete_tag_from_other_world_is_404(client, world) -> None:
    await client.post(f"/api/worlds/{world['id']}/tags", json={"name": "dead"})
    tag_id = (await client.get(f"/api/worlds/{world['id']}/tags")).json()["items"][0]["id"]
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()

    assert (await client.delete(f"/api/worlds/{other['id']}/tags/{tag_id}")).status_code == 404


async def test_set_tags_on_other_worlds_entity_is_404(client, world) -> None:
    frodo = await _person(client, world, "Frodo")
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()

    resp = await client.put(
        f"/api/worlds/{other['id']}/entities/{frodo['id']}/tags", json={"names": ["x"]}
    )
    assert resp.status_code == 404


async def test_concurrent_tag_create_does_not_500(client, database_engine, world):
    """Another writer inserts the same tag name mid-request. The old
    SELECT-then-INSERT get_or_create_tags dies with IntegrityError at
    commit; the ON CONFLICT version waits out the racer and reuses the row."""
    wid = world["id"]
    types = (await client.get(f"/api/worlds/{wid}/entities/types")).json()
    entity = (
        await client.post(
            f"/api/worlds/{wid}/entities",
            json={
                "entity_type_id": types[0]["id"],
                "name": "Raced",
            },
        )
    ).json()

    async def racer() -> None:
        async with database_engine.begin() as conn:
            await conn.execute(
                sql_text("INSERT INTO tags (id, world_id, name) VALUES (:id, :w, 'contested')"),
                {"id": str(uuid.uuid4()), "w": wid},
            )
            # hold the uncommitted row while the API request runs into it
            await asyncio.sleep(0.3)

    async def api_call():
        await asyncio.sleep(0.05)  # let the racer insert first
        return await client.put(
            f"/api/worlds/{wid}/entities/{entity['id']}/tags",
            json={"names": ["contested"]},
        )

    _, resp = await asyncio.gather(racer(), api_call())
    assert resp.status_code == 200
    assert [t["name"] for t in resp.json()] == ["contested"]


def _tags_url(world: dict, entity: dict) -> str:
    return f"/api/worlds/{world['id']}/entities/{entity['id']}/tags"


async def _tags_of(client: httpx.AsyncClient, world: dict, entity: dict) -> list[str]:
    detail = await client.get(f"/api/worlds/{world['id']}/entities/{entity['id']}")
    return [t["name"] for t in detail.json()["tags"]]


async def _all_tags(client: httpx.AsyncClient, world: dict) -> list[str]:
    page = (await client.get(f"/api/worlds/{world['id']}/tags")).json()
    return [t["name"] for t in page["items"]]


@asynccontextmanager
async def _held(database_engine, entity: dict):
    """Holds the entity's row until the requests made inside are all under way,
    so that they overlap for certain."""
    async with database_engine.begin() as conn:
        await conn.execute(
            sql_text("SELECT 1 FROM entities WHERE id = :id FOR UPDATE"), {"id": entity["id"]}
        )
        yield
        await asyncio.sleep(0.3)


async def test_two_people_who_saw_no_tags_both_keep_theirs(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    frodo = await _person(client, world, "Frodo")

    first = await client.patch(_tags_url(world, frodo), json={"add": ["siege"]})
    second = await bob_client.patch(_tags_url(world, frodo), json={"add": ["canon"]})

    assert first.status_code == second.status_code == 200
    assert [t["name"] for t in second.json()] == ["canon", "siege"]
    assert await _tags_of(client, world, frodo) == ["canon", "siege"]


async def test_change_tags_adds_and_removes_by_normalized_name(client, world) -> None:
    frodo = await _person(client, world, "Frodo")
    url = _tags_url(world, frodo)
    await client.patch(url, json={"add": ["dead", "hobbit"]})

    resp = await client.patch(url, json={"add": ["#Magic User", "hobbit"], "remove": ["#DEAD"]})
    assert resp.status_code == 200
    assert [t["name"] for t in resp.json()] == ["hobbit", "magic-user"]
    assert await _tags_of(client, world, frodo) == ["hobbit", "magic-user"]

    # What isn't there is neither removed nor made.
    resp = await client.patch(url, json={"remove": ["never-made"]})
    assert [t["name"] for t in resp.json()] == ["hobbit", "magic-user"]
    assert await _all_tags(client, world) == ["dead", "hobbit", "magic-user"]

    resp = await client.patch(url, json={})
    assert resp.status_code == 200
    assert [t["name"] for t in resp.json()] == ["hobbit", "magic-user"]


@pytest.mark.parametrize(
    "changes",
    [
        {"add": ["new", "Magic User"], "remove": ["#magic-user"]},
        {"add": ["new", " "]},
        {"add": ["new"], "remove": ["x" * 101]},
        {"add": [f"t{i}" for i in range(51)]},
        {"remove": [f"t{i}" for i in range(51)]},
    ],
)
async def test_change_tags_refuses_as_a_whole(client, world, changes) -> None:
    frodo = await _person(client, world, "Frodo")

    resp = await client.patch(_tags_url(world, frodo), json=changes)

    assert resp.status_code == 422
    assert await _all_tags(client, world) == []


async def test_change_tags_answers_in_the_entitys_order(client, world) -> None:
    frodo = await _person(client, world, "Frodo")

    resp = await client.patch(_tags_url(world, frodo), json={"add": ["a-c", "ab", "é", "f"]})

    assert [t["name"] for t in resp.json()] == await _tags_of(client, world, frodo)


async def test_change_tags_on_other_worlds_entity_is_404(client, world) -> None:
    frodo = await _person(client, world, "Frodo")
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()

    resp = await client.patch(_tags_url(other, frodo), json={"add": ["x"]})

    assert resp.status_code == 404


async def test_tag_changes_at_once_are_all_kept(client, database_engine, world) -> None:
    frodo = await _person(client, world, "Frodo")
    url = _tags_url(world, frodo)
    await client.patch(url, json={"add": ["old"]})

    async with _held(database_engine, frodo):
        calls = [
            asyncio.create_task(client.patch(url, json={"add": [name], "remove": ["old"]}))
            for name in ("siege", "canon", "canon")
        ]
        await asyncio.sleep(0.3)

    assert [r.status_code for r in await asyncio.gather(*calls)] == [200, 200, 200]
    assert await _tags_of(client, world, frodo) == ["canon", "siege"]


@pytest.mark.parametrize(
    "other",
    [{"operation": "add_tags", "tags": ["new"]}, {"operation": "remove_tags", "tags": ["old"]}],
)
async def test_tag_change_and_batch_at_once(client, database_engine, world, other) -> None:
    frodo = await _person(client, world, "Frodo")
    url = _tags_url(world, frodo)
    await client.patch(url, json={"add": ["old"]})

    async with _held(database_engine, frodo):
        calls = [
            asyncio.create_task(client.patch(url, json={"add": ["new"], "remove": ["old"]})),
            asyncio.create_task(
                client.post(
                    f"/api/worlds/{world['id']}/entities/batch",
                    json={**other, "entity_ids": [frodo["id"]]},
                )
            ),
        ]
        await asyncio.sleep(0.3)

    assert [r.status_code for r in await asyncio.gather(*calls)] == [200, 200]
    assert await _tags_of(client, world, frodo) == ["new"]


async def test_replacing_tags_waits_for_its_turn(client, database_engine, world) -> None:
    frodo = await _person(client, world, "Frodo")
    url = _tags_url(world, frodo)
    await client.patch(url, json={"add": ["old"]})

    async with _held(database_engine, frodo):
        # Only takes away, which the database would let through on its own.
        replacing = asyncio.create_task(client.put(url, json={"names": []}))
        await asyncio.sleep(0.3)
        assert not replacing.done()

    assert (await replacing).status_code == 200


@pytest.mark.parametrize("change", ["patch", "put", "batch"])
async def test_tag_change_and_delete_at_once(client, database_engine, world, change) -> None:
    frodo = await _person(client, world, "Frodo")
    url = _tags_url(world, frodo)
    await client.patch(url, json={"add": ["old"]})
    changes = {
        "patch": ("PATCH", url, {"remove": ["old"]}),
        "put": ("PUT", url, {"names": []}),
        "batch": (
            "POST",
            f"/api/worlds/{world['id']}/entities/batch",
            {"operation": "remove_tags", "tags": ["old"], "entity_ids": [frodo["id"]]},
        ),
    }
    method, change_url, body = changes[change]

    async with _held(database_engine, frodo):
        changing = asyncio.create_task(client.request(method, change_url, json=body))
        # First in line for the entity.
        await asyncio.sleep(0.2)
        deleting = asyncio.create_task(
            client.delete(f"/api/worlds/{world['id']}/entities/{frodo['id']}")
        )
        await asyncio.sleep(0.3)

    assert (await changing).status_code == 200
    assert (await deleting).status_code == 204


@pytest.mark.parametrize("change", ["patch", "batch"])
async def test_tag_change_as_its_world_is_deleted(client, database_engine, world, change) -> None:
    frodo = await _person(client, world, "Frodo")
    method, url, body = {
        "patch": ("PATCH", _tags_url(world, frodo), {"add": ["new"]}),
        "batch": (
            "POST",
            f"/api/worlds/{world['id']}/entities/batch",
            {"operation": "add_tags", "tags": ["new"], "entity_ids": [frodo["id"]]},
        ),
    }[change]

    # Keeps the entity from being deleted, not from being changed.
    held = "SELECT 1 FROM entities WHERE id = :id FOR KEY SHARE"
    async with rows_held(database_engine, held, id=frodo["id"]) as until_waiting:
        deleting = asyncio.create_task(client.delete(f"/api/worlds/{world['id']}"))
        await until_waiting(1)
        changing = asyncio.create_task(client.request(method, url, json=body))
        await until_waiting(2)

    assert (await deleting).status_code == 204
    assert (await changing).status_code == 404
