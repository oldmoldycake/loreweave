import httpx


async def _entity(client: httpx.AsyncClient, world: dict, name: str, **extra) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == "person")
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name, **extra},
    )
    assert resp.status_code == 201
    return resp.json()


async def test_search_ranks_name_matches_first(client, world) -> None:
    await _entity(client, world, "Smaug the Dragon")
    await _entity(client, world, "Bilbo", body="He once faced a dragon under the mountain.")

    results = (await client.get(f"/api/worlds/{world['id']}/search?q=dragon")).json()
    assert [r["name"] for r in results] == ["Smaug the Dragon", "Bilbo"]
    assert results[0]["rank"] > results[1]["rank"]


async def test_search_snippet_highlights_matches(client, world) -> None:
    await _entity(client, world, "Bilbo", body="He once faced a dragon under the mountain.")
    results = (await client.get(f"/api/worlds/{world['id']}/search?q=dragon")).json()
    assert "«dragon»" in results[0]["snippet"]


async def test_search_is_world_scoped(client, world) -> None:
    await _entity(client, world, "Smaug the Dragon")
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    results = (await client.get(f"/api/worlds/{other['id']}/search?q=dragon")).json()
    assert results == []


async def test_search_rejects_short_query(client, world) -> None:
    resp = await client.get(f"/api/worlds/{world['id']}/search?q=a")
    assert resp.status_code == 422


async def test_dev_notes_are_not_searchable(client, world) -> None:
    await _entity(client, world, "Bilbo", dev_notes="secret xyzzy backstory")
    results = (await client.get(f"/api/worlds/{world['id']}/search?q=xyzzy")).json()
    assert results == []
