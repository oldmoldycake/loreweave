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


async def _hide(client: httpx.AsyncClient, world: dict, entity: dict) -> None:
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{entity['id']}",
        json={"hidden_from_public": True},
    )
    assert resp.status_code == 200


async def test_public_entity_relationships_hide_hidden_other(client, world, anon) -> None:
    await _publish(client, world)
    alice = await _entity(client, world, "Alice")
    bob = await _entity(client, world, "Bob Hidden")
    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    rtype_id = next(t["id"] for t in rtypes if t["key"] == "ally-of")
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": rtype_id,
            "source_entity_id": alice["id"],
            "target_entity_id": bob["id"],
        },
    )
    assert resp.status_code == 201
    await _hide(client, world, bob)
    detail = (await anon.get(f"/api/public/{world['slug']}/entities/{alice['slug']}")).json()
    assert detail["relationships"] == []


async def test_public_entity_backlinks_hide_hidden_source(client, world, anon) -> None:
    await _publish(client, world)
    target = await _entity(client, world, "Target")
    source = await _entity(client, world, "Source Hidden", body="Mentions [[Target]] in passing.")
    await _hide(client, world, source)
    detail = (await anon.get(f"/api/public/{world['slug']}/entities/{target['slug']}")).json()
    assert detail["backlinks"] == []


async def test_public_entity_links_null_slug_for_hidden_and_missing(client, world, anon) -> None:
    await _publish(client, world)
    hidden_target = await _entity(client, world, "Hidden Target")
    await _hide(client, world, hidden_target)
    linker = await _entity(
        client,
        world,
        "Linker",
        body="Sees [[Hidden Target]] and [[Nonexistent Ghost]].",
    )
    detail = (await anon.get(f"/api/public/{world['slug']}/entities/{linker['slug']}")).json()
    links_by_name = {link["name"]: link["slug"] for link in detail["links"]}
    assert links_by_name["Hidden Target"] is None
    assert links_by_name["Nonexistent Ghost"] is None


async def test_public_hidden_entity_detail_404(client, world, anon) -> None:
    await _publish(client, world)
    secretive = await _entity(client, world, "Secretive")
    await _hide(client, world, secretive)
    resp = await anon.get(f"/api/public/{world['slug']}/entities/{secretive['slug']}")
    assert resp.status_code == 404


async def test_public_world_tags_exclude_hidden_only(client, world, anon) -> None:
    await _publish(client, world)
    visible = await _entity(client, world, "Visible Tagged")
    hidden = await _entity(client, world, "Hidden Tagged")
    resp = await client.put(
        f"/api/worlds/{world['id']}/entities/{visible['id']}/tags",
        json={"names": ["shared-tag"]},
    )
    assert resp.status_code == 200
    resp = await client.put(
        f"/api/worlds/{world['id']}/entities/{hidden['id']}/tags",
        json={"names": ["secret-only-tag"]},
    )
    assert resp.status_code == 200
    await _hide(client, world, hidden)
    body = (await anon.get(f"/api/public/{world['slug']}")).json()
    assert "shared-tag" in body["tags"]
    assert "secret-only-tag" not in body["tags"]
