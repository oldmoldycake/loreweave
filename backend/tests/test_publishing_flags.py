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
