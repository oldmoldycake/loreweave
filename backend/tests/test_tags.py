import httpx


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

    tags = (await client.get(f"/api/worlds/{world['id']}/tags")).json()
    hobbit = next(t for t in tags if t["name"] == "hobbit")
    assert hobbit["entity_count"] == 2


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

    tags_after = (await client.get(f"/api/worlds/{world['id']}/tags")).json()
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
    tag_id = (await client.get(f"/api/worlds/{world['id']}/tags")).json()[0]["id"]
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()

    assert (
        await client.delete(f"/api/worlds/{other['id']}/tags/{tag_id}")
    ).status_code == 404


async def test_set_tags_on_other_worlds_entity_is_404(client, world) -> None:
    frodo = await _person(client, world, "Frodo")
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()

    resp = await client.put(
        f"/api/worlds/{other['id']}/entities/{frodo['id']}/tags", json={"names": ["x"]}
    )
    assert resp.status_code == 404
