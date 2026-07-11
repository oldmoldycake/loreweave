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
        client, world,
        forward_label="apprentice of", inverse_label="mentor of", is_directional=True,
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

    monkeypatch.setattr(
        "app.services.relationship_types.unique_type_key", _fake_unique_type_key
    )

    resp = await _create_type(client, world, forward_label="foe of", is_directional=False)
    assert resp.status_code == 409


async def test_non_member_gets_404(client, world) -> None:
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/register",
        json={"email": "ben@example.com", "password": "another fine passphrase",
              "display_name": "Ben"},
    )
    resp = await client.get(f"/api/worlds/{world['id']}/relationships/types")
    assert resp.status_code == 404
