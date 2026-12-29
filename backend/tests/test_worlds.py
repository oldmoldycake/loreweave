import asyncio

import httpx

ANA = {"email": "ana@example.com", "password": "correct horse battery", "display_name": "Ana"}
BEN = {"email": "ben@example.com", "password": "another fine passphrase", "display_name": "Ben"}


async def _register(client: httpx.AsyncClient, user: dict) -> dict:
    resp = await client.post("/api/auth/register", json=user)
    assert resp.status_code == 201
    return resp.json()


async def test_create_world_requires_auth(client: httpx.AsyncClient) -> None:
    resp = await client.post("/api/worlds", json={"name": "Middle Earth"})
    assert resp.status_code == 401


async def test_create_world_returns_world_with_slug(client: httpx.AsyncClient) -> None:
    ana = await _register(client, ANA)
    resp = await client.post(
        "/api/worlds", json={"name": "Middle Earth", "description": "There and back again"}
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["name"] == "Middle Earth"
    assert body["slug"] == "middle-earth"
    assert body["description"] == "There and back again"
    assert body["owner_id"] == ana["id"]


async def test_duplicate_names_get_unique_slugs(client: httpx.AsyncClient) -> None:
    await _register(client, ANA)
    first = await client.post("/api/worlds", json={"name": "Aria"})
    second = await client.post("/api/worlds", json={"name": "Aria"})
    assert first.json()["slug"] == "aria"
    assert second.json()["slug"] == "aria-2"


async def test_worlds_of_one_name_created_at_once(client: httpx.AsyncClient) -> None:
    await _register(client, ANA)
    responses = await asyncio.gather(
        *(client.post("/api/worlds", json={"name": "Aria"}) for _ in range(6))
    )
    assert [r.status_code for r in responses] == [201] * 6
    slugs = {r.json()["slug"] for r in responses}
    assert slugs == {"aria", *(f"aria-{n}" for n in range(2, 7))}


async def test_list_my_worlds(client: httpx.AsyncClient) -> None:
    await _register(client, ANA)
    await client.post("/api/worlds", json={"name": "Aria"})
    await client.post("/api/worlds", json={"name": "Bellum"})

    resp = await client.get("/api/worlds")
    assert resp.status_code == 200
    assert [w["name"] for w in resp.json()] == ["Aria", "Bellum"]


async def test_get_world_by_id(client: httpx.AsyncClient) -> None:
    await _register(client, ANA)
    created = await client.post("/api/worlds", json={"name": "Aria"})
    world_id = created.json()["id"]

    resp = await client.get(f"/api/worlds/{world_id}")
    assert resp.status_code == 200
    assert resp.json()["name"] == "Aria"


async def test_other_users_world_is_invisible(client: httpx.AsyncClient) -> None:
    await _register(client, ANA)
    created = await client.post("/api/worlds", json={"name": "Anas Secret World"})
    world_id = created.json()["id"]
    await client.post("/api/auth/logout")

    await _register(client, BEN)
    assert (await client.get(f"/api/worlds/{world_id}")).status_code == 404
    assert (await client.get("/api/worlds")).json() == []


async def test_world_list_carries_entity_stats(client: httpx.AsyncClient, world) -> None:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    for name in ("Frodo", "Sam"):
        resp = await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": name},
        )
        assert resp.status_code == 201

    [listed] = (await client.get("/api/worlds")).json()
    assert listed["entity_count"] == 2
    assert listed["last_entity_edit"] is not None


async def test_get_world_returns_real_entity_stats(client: httpx.AsyncClient, world) -> None:
    """The single-world GET route computes its own stats (world_stats)
    rather than the LIST route's correlated subqueries — verify it isn't
    silently defaulting to 0/None for a world that actually has entities."""
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    for name in ("Frodo", "Sam"):
        resp = await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": name},
        )
        assert resp.status_code == 201

    fetched = (await client.get(f"/api/worlds/{world['id']}")).json()
    assert fetched["entity_count"] == 2
    assert fetched["last_entity_edit"] is not None


async def test_world_reports_hidden_entity_count(client: httpx.AsyncClient, world) -> None:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    a = await client.post(
        f"/api/worlds/{world['id']}/entities", json={"entity_type_id": person, "name": "A"}
    )
    await client.post(
        f"/api/worlds/{world['id']}/entities", json={"entity_type_id": person, "name": "B"}
    )
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{a.json()['id']}",
        json={"hidden_from_public": True},
    )
    got = (await client.get(f"/api/worlds/{world['id']}")).json()
    assert got["entity_count"] == 2 and got["hidden_entity_count"] == 1
    [listed] = (await client.get("/api/worlds")).json()
    assert listed["hidden_entity_count"] == 1


async def test_patch_world_returns_real_entity_stats(client: httpx.AsyncClient, world) -> None:
    """PATCH computes its own stats too (like GET) — verify updating a world
    (e.g. publishing it) doesn't silently reset entity_count/
    hidden_entity_count back to their create-time defaults of 0."""
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    a = await client.post(
        f"/api/worlds/{world['id']}/entities", json={"entity_type_id": person, "name": "A"}
    )
    await client.post(
        f"/api/worlds/{world['id']}/entities", json={"entity_type_id": person, "name": "B"}
    )
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{a.json()['id']}",
        json={"hidden_from_public": True},
    )

    resp = await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["entity_count"] == 2
    assert body["hidden_entity_count"] == 1


async def test_world_responses_expose_caller_role(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    # create response carried it too
    assert world["role"] == "owner"
    assert (await client.get(f"/api/worlds/{world['id']}")).json()["role"] == "owner"
    assert (await bob_client.get(f"/api/worlds/{world['id']}")).json()["role"] == "editor"
    [listed] = (await bob_client.get("/api/worlds")).json()
    assert listed["role"] == "editor"
