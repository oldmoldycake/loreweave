import httpx


async def _entity(client: httpx.AsyncClient, world: dict, key: str, name: str, **extra) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == key)
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name, **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _links(client, world, entity_id: str) -> dict:
    resp = await client.get(f"/api/worlds/{world['id']}/entities/{entity_id}/links")
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _backlinks(client, world, entity_id: str) -> list[dict]:
    resp = await client.get(f"/api/worlds/{world['id']}/entities/{entity_id}/backlinks")
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_links_split_resolved_and_unresolved(client, world) -> None:
    shire = await _entity(client, world, "place", "The Shire")
    sam = await _entity(client, world, "person", "Samwise Gamgee")
    frodo = await _entity(
        client,
        world,
        "person",
        "Frodo",
        body="Born in [[The Shire]]; friend of [[Samwise Gamgee|Sam]];"
        " haunted by [[Zirak-zigil]] and [[Azanulbizar]].",
    )
    links = await _links(client, world, frodo["id"])
    assert [(r["name"], r["entity"]["id"]) for r in links["resolved"]] == [
        ("Samwise Gamgee", sam["id"]),
        ("The Shire", shire["id"]),
    ]  # ordered by entity name
    assert links["unresolved"] == ["Azanulbizar", "Zirak-zigil"]  # alphabetical


async def test_backlinks_list_referencing_sources(client, world) -> None:
    shire = await _entity(client, world, "place", "The Shire")
    await _entity(client, world, "person", "Frodo", body="Born in [[The Shire]].")
    await _entity(client, world, "person", "Sam", body="Gardener of [[The Shire]].")
    await _entity(client, world, "person", "Boromir", body="Never went there.")
    backlinks = await _backlinks(client, world, shire["id"])
    assert [b["name"] for b in backlinks] == ["Frodo", "Sam"]


async def test_backlinks_populate_when_unresolved_is_adopted(client, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo", body="Cousin of [[Merry]].")
    merry = await _entity(client, world, "person", "Merry")
    links = await _links(client, world, frodo["id"])
    assert links["unresolved"] == []
    assert links["resolved"][0]["entity"]["id"] == merry["id"]
    assert [b["id"] for b in await _backlinks(client, world, merry["id"])] == [frodo["id"]]


async def test_deleting_target_unresolves_the_mention(client, world) -> None:
    """Deleting the target entity converts the mention to unresolved rather
    than dropping it outright (wikilinks.unresolve_inbound_mentions) — the
    link survives as unresolved prose instead of vanishing. A subsequent
    save that repeats the same link text must not choke on the row already
    being unresolved."""
    merry = await _entity(client, world, "person", "Merry")
    frodo = await _entity(client, world, "person", "Frodo", body="Cousin of [[Merry]].")
    resp = await client.delete(f"/api/worlds/{world['id']}/entities/{merry['id']}")
    assert resp.status_code == 204
    links = await _links(client, world, frodo["id"])
    assert links == {"resolved": [], "unresolved": ["Merry"]}
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{frodo['id']}",
        json={"body": "Cousin of [[Merry]]. Still."},
    )
    assert resp.status_code == 200
    assert (await _links(client, world, frodo["id"]))["unresolved"] == ["Merry"]


async def test_links_isolated_between_worlds(client, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo", body="[[Sam]]")
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    resp = await client.get(f"/api/worlds/{other['id']}/entities/{frodo['id']}/links")
    assert resp.status_code == 404
    resp = await client.get(f"/api/worlds/{other['id']}/entities/{frodo['id']}/backlinks")
    assert resp.status_code == 404


async def test_non_member_gets_404(client, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/register",
        json={
            "email": "ben@example.com",
            "password": "another fine passphrase",
            "display_name": "Ben",
        },
    )
    resp = await client.get(f"/api/worlds/{world['id']}/entities/{frodo['id']}/links")
    assert resp.status_code == 404
