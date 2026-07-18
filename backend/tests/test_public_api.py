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


async def _publish(client, world) -> None:
    resp = await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    assert resp.status_code == 200


async def test_public_world_404_until_published(client, world, anon) -> None:
    resp = await anon.get(f"/api/public/{world['slug']}")
    assert resp.status_code == 404
    await _publish(client, world)
    resp = await anon.get(f"/api/public/{world['slug']}")
    assert resp.status_code == 200
    body = resp.json()
    assert body["name"] == "Aria" and body["entity_count"] == 0
    assert {t["key"] for t in body["types"]} >= {"person", "place"}


async def test_public_entities_and_detail(client, world, anon) -> None:
    await _publish(client, world)
    e = await _entity(
        client,
        world,
        "Frodo",
        summary="A hobbit",
        body="Knows [[Sam]] well.",
        dev_notes="SECRET-DEV-NOTE",
    )
    await _entity(client, world, "Sam")
    page = (await anon.get(f"/api/public/{world['slug']}/entities")).json()
    assert page["total"] == 2
    detail = (await anon.get(f"/api/public/{world['slug']}/entities/{e['slug']}")).json()
    assert detail["name"] == "Frodo"
    assert "dev_notes" not in detail
    assert {"name": "Sam", "slug": "sam"} in [
        {"name": link["name"], "slug": link["slug"]} for link in detail["links"]
    ]


async def test_public_search_filters_hidden(client, world, anon) -> None:
    await _publish(client, world)
    await _entity(client, world, "Ashenford")
    hidden = await _entity(client, world, "Ashen Secret")
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{hidden['id']}",
        json={"hidden_from_public": True},
    )
    rows = (await anon.get(f"/api/public/{world['slug']}/search?q=ashen")).json()
    assert [r["name"] for r in rows] == ["Ashenford"]


async def test_public_unknown_slug_404(anon) -> None:
    assert (await anon.get("/api/public/nope")).status_code == 404
