import httpx


async def _create_type(client: httpx.AsyncClient, world: dict, **body) -> httpx.Response:
    return await client.post(f"/api/worlds/{world['id']}/relationships/types", json=body)


async def test_list_relationship_types(client, world) -> None:
    resp = await client.get(f"/api/worlds/{world['id']}/relationships/types")
    assert resp.status_code == 200
    types = resp.json()
    assert len(types) == 10
    assert types[0]["key"] == "parent-of"
    assert types[0]["forward_label"] == "parent of"
    assert types[0]["inverse_label"] == "child of"
    assert types[0]["is_directional"] is True
    assert types[0]["is_builtin"] is True


async def test_create_directional_type(client, world) -> None:
    resp = await _create_type(
        client,
        world,
        forward_label="apprentice of",
        inverse_label="mentor of",
        is_directional=True,
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["key"] == "apprentice-of"
    assert body["inverse_label"] == "mentor of"
    assert body["is_symmetric"] is False
    assert body["is_builtin"] is False
    assert body["sort_order"] == 10  # after the ten builtins


async def test_create_symmetric_type_autofills_inverse(client, world) -> None:
    resp = await _create_type(client, world, forward_label="rival of", is_directional=False)
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["is_symmetric"] is True
    assert body["inverse_label"] == "rival of"


async def test_directional_type_requires_inverse_label(client, world) -> None:
    resp = await _create_type(client, world, forward_label="apprentice of", is_directional=True)
    assert resp.status_code == 422


async def test_type_keys_get_suffixed(client, world) -> None:
    first = await _create_type(client, world, forward_label="rival of", is_directional=False)
    second = await _create_type(client, world, forward_label="rival of", is_directional=False)
    assert first.json()["key"] == "rival-of"
    assert second.json()["key"] == "rival-of-2"


async def test_concurrent_duplicate_key_returns_409(client, world, monkeypatch) -> None:
    first = await _create_type(client, world, forward_label="rival of", is_directional=False)
    assert first.status_code == 201, first.text
    taken_key = first.json()["key"]

    async def _fake_unique_type_key(db, world_id, label) -> str:
        # Simulates the race window: another request took the "free" key
        # between the read and this request's insert.
        return taken_key

    monkeypatch.setattr("app.services.relationship_types.unique_type_key", _fake_unique_type_key)

    resp = await _create_type(client, world, forward_label="foe of", is_directional=False)
    assert resp.status_code == 409


async def test_non_member_gets_404(client, world) -> None:
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/register",
        json={
            "email": "ben@example.com",
            "password": "another fine passphrase",
            "display_name": "Ben",
        },
    )
    resp = await client.get(f"/api/worlds/{world['id']}/relationships/types")
    assert resp.status_code == 404


async def test_patch_custom_relationship_type_labels(client, world) -> None:
    created = (
        await _create_type(
            client,
            world,
            forward_label="apprentice of",
            inverse_label="mentor of",
            is_directional=True,
        )
    ).json()
    url = f"/api/worlds/{world['id']}/relationships/types/{created['id']}"
    resp = await client.patch(url, json={"forward_label": "student of"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["forward_label"] == "student of"
    assert resp.json()["inverse_label"] == "mentor of"
    assert (await client.patch(url, json={"forward_label": None})).status_code == 422


async def test_patch_symmetric_type_syncs_labels(client, world) -> None:
    created = (
        await _create_type(client, world, forward_label="rival of", is_directional=False)
    ).json()
    url = f"/api/worlds/{world['id']}/relationships/types/{created['id']}"
    # Symmetric types read one label from both ends.
    assert (await client.patch(url, json={"inverse_label": "nemesis of"})).status_code == 422
    resp = await client.patch(url, json={"forward_label": "nemesis of"})
    assert resp.json()["inverse_label"] == "nemesis of"


async def test_patch_builtin_relationship_type_409(client, world) -> None:
    types = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    builtin = next(t for t in types if t["is_builtin"])
    resp = await client.patch(
        f"/api/worlds/{world['id']}/relationships/types/{builtin['id']}",
        json={"forward_label": "renamed"},
    )
    assert resp.status_code == 409


async def test_delete_relationship_type_rules(client, world) -> None:
    types = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    builtin = next(t for t in types if t["is_builtin"])
    base = f"/api/worlds/{world['id']}/relationships/types"
    assert (await client.delete(f"{base}/{builtin['id']}")).status_code == 409

    custom = (
        await _create_type(client, world, forward_label="rival of", is_directional=False)
    ).json()

    # In use → 409.
    etypes = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in etypes if t["key"] == "person")
    ids = []
    for name in ("Frodo", "Sam"):
        resp = await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": name},
        )
        ids.append(resp.json()["id"])
    rel = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": custom["id"],
            "source_entity_id": ids[0],
            "target_entity_id": ids[1],
        },
    )
    assert rel.status_code == 201
    resp = await client.delete(f"{base}/{custom['id']}")
    assert resp.status_code == 409
    assert resp.json()["detail"] == "1 relationship still uses this type"

    # Unused custom → 204.
    await client.delete(f"/api/worlds/{world['id']}/relationships/{rel.json()['id']}")
    assert (await client.delete(f"{base}/{custom['id']}")).status_code == 204


async def test_delete_race_returns_409(client, world, monkeypatch) -> None:
    """TOCTOU net: a row inserted between the in-use count and the delete's
    commit must surface as 409, not a raw FK-violation 500. The race window
    itself isn't reachable from a single test client, so the in-use count
    is faked to 0 while a real relationship of this type exists — the
    delete then proceeds and the commit hits the FK violation for real."""
    custom = (
        await _create_type(client, world, forward_label="rival of", is_directional=False)
    ).json()
    etypes = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in etypes if t["key"] == "person")
    ids = []
    for name in ("Frodo", "Sam"):
        resp = await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": name},
        )
        ids.append(resp.json()["id"])
    rel = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": custom["id"],
            "source_entity_id": ids[0],
            "target_entity_id": ids[1],
        },
    )
    assert rel.status_code == 201, rel.text

    from sqlalchemy.ext.asyncio import AsyncSession

    original_scalar = AsyncSession.scalar

    async def _fake_scalar(self, statement, *args, **kwargs):
        if "count(" in str(statement).lower():
            return 0
        return await original_scalar(self, statement, *args, **kwargs)

    monkeypatch.setattr(AsyncSession, "scalar", _fake_scalar)

    resp = await client.delete(f"/api/worlds/{world['id']}/relationships/types/{custom['id']}")
    assert resp.status_code == 409
