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


async def test_prefix_matches_partial_word(client, world) -> None:
    await _entity(client, world, "The Sundering")
    results = (await client.get(f"/api/worlds/{world['id']}/search?q=sund")).json()
    assert [r["name"] for r in results] == ["The Sundering"]


async def test_prefix_matches_multiword_with_stopword(client, world) -> None:
    await _entity(client, world, "The Ashen Bastion")
    results = (await client.get(f"/api/worlds/{world['id']}/search?q=the ash")).json()
    assert [r["name"] for r in results] == ["The Ashen Bastion"]


async def test_name_prefix_outranks_body_mention(client, world) -> None:
    await _entity(client, world, "Ashenford")
    await _entity(client, world, "Bram", body="He fled the ashen wastes long ago.")
    results = (await client.get(f"/api/worlds/{world['id']}/search?q=ashen")).json()
    assert results[0]["name"] == "Ashenford"


async def test_whole_word_search_still_works(client, world) -> None:
    await _entity(client, world, "Bilbo", body="He once faced a dragon under the mountain.")
    results = (await client.get(f"/api/worlds/{world['id']}/search?q=dragon")).json()
    assert results and results[0]["name"] == "Bilbo"
    assert "«dragon»" in results[0]["snippet"]


async def test_punctuation_only_query_returns_empty(client, world) -> None:
    await _entity(client, world, "Bilbo")
    results = (await client.get(f"/api/worlds/{world['id']}/search?q=%26%26")).json()
    assert results == []


async def test_apostrophe_only_query_returns_empty(client, world) -> None:
    await _entity(client, world, "Bilbo")
    results = (await client.get(f"/api/worlds/{world['id']}/search?q=%27%27")).json()
    assert results == []


async def test_trailing_apostrophe_still_prefix_matches(client, world) -> None:
    await _entity(client, world, "Famille Estate")
    results = (await client.get(f"/api/worlds/{world['id']}/search?q=famille%27")).json()
    assert [r["name"] for r in results] == ["Famille Estate"]


async def test_leading_apostrophe_still_prefix_matches(client, world) -> None:
    await _entity(client, world, "Famille Estate")
    results = (await client.get(f"/api/worlds/{world['id']}/search?q=%27famille")).json()
    assert [r["name"] for r in results] == ["Famille Estate"]


async def _names(client: httpx.AsyncClient, world: dict, q: str) -> list[str]:
    resp = await client.get(f"/api/worlds/{world['id']}/search", params={"q": q})
    assert resp.status_code == 200
    return [r["name"] for r in resp.json()]


async def test_names_the_full_text_index_drops_are_found(client, world) -> None:
    for name in ("William", "Will", "The Below"):
        await _entity(client, world, name)
    assert await _names(client, world, "Will") == ["Will", "William"]
    assert await _names(client, world, "The Below") == ["The Below"]


async def test_every_prefix_of_a_name_finds_it(client, world) -> None:
    name = "Hastings"
    await _entity(client, world, name)
    for end in range(2, len(name) + 1):
        assert await _names(client, world, name[:end]) == [name], name[:end]


async def test_part_of_a_name_finds_it(client, world) -> None:
    await _entity(client, world, "Hastings")
    assert await _names(client, world, "sting") == ["Hastings"]


async def test_hyphen_or_lone_dash_keeps_the_prefix_match(client, world) -> None:
    await _entity(client, world, "Bram", body="He fled from the Al-Rashidun wastes.")
    assert await _names(client, world, "Al-Rash") == ["Bram"]
    assert await _names(client, world, "fled - wast") == ["Bram"]
