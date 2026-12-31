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


async def _names(client: httpx.AsyncClient, world: dict, q: str) -> list[str]:
    resp = await client.get(f"/api/worlds/{world['id']}/search", params={"q": q})
    assert resp.status_code == 200
    return [r["name"] for r in resp.json()]


async def test_exact_name_comes_first_among_more_matches_than_fit(client, world) -> None:
    for i in range(22):
        await _entity(client, world, f"Ann {i:02}", body="Ann, Ann and Ann again.")
    await _entity(client, world, "Ann")
    names = await _names(client, world, "ann")
    assert len(names) == 20
    assert names[0] == "Ann"


async def test_exact_then_start_then_part_of_name_then_text(client, world) -> None:
    await _entity(client, world, "Scribe", body="The ford, the ford, the ford.")
    await _entity(client, world, "Old Ford")
    await _entity(client, world, "Fordham")
    await _entity(client, world, "Ford")
    assert await _names(client, world, "ford") == ["Ford", "Fordham", "Old Ford", "Scribe"]


async def test_equal_matches_are_ordered_by_id(client, world) -> None:
    ids = [(await _entity(client, world, "Twin"))["id"] for _ in range(4)]
    rows = (await client.get(f"/api/worlds/{world['id']}/search?q=twin")).json()
    assert [r["id"] for r in rows] == sorted(ids)


async def test_quotes_and_minus_work_as_written(client, world) -> None:
    await _entity(client, world, "First", body="A silver crown in the tree.")
    await _entity(client, world, "Second", body="A crown made of silver.")
    assert await _names(client, world, '"silver crown"') == ["First"]
    assert await _names(client, world, "crown -tree") == ["Second"]
    rows = (
        await client.get(f"/api/worlds/{world['id']}/search", params={"q": "crown -tree"})
    ).json()
    assert "«crown»" in rows[0]["snippet"]


async def test_lone_minus_excludes_nothing(client, world) -> None:
    await _entity(client, world, "Bram", body="He fled from the wastes.")
    await _entity(client, world, "Mira", body="She fled from the city.")
    for q in ("fled - wastes", "fled -- wastes"):
        assert await _names(client, world, q) == ["Bram"], q
    assert await _names(client, world, "- wastes") == ["Bram"]


async def test_name_is_found_while_its_quotes_are_typed(client, world) -> None:
    await _entity(client, world, "The Silver Crown")
    for q in ('"silver cro', '"silver crown', '"silver crown"'):
        assert await _names(client, world, q) == ["The Silver Crown"], q


async def test_quoted_or_spaced_name_is_found(client, world) -> None:
    await _entity(client, world, "The Below")
    assert await _names(client, world, '"The Below"') == ["The Below"]
    assert await _names(client, world, "  The \t  Below ") == ["The Below"]


async def test_empty_quotes_match_nothing(client, world) -> None:
    await _entity(client, world, "Bilbo")
    assert await _names(client, world, '""') == []
    assert await _names(client, world, "  ") == []


async def test_like_wildcards_match_themselves(client, world) -> None:
    for name in ("100% Proof", "1000 Proof", "Snake_Eye", "Snakes Eye", "Back\\Door"):
        await _entity(client, world, name)
    assert await _names(client, world, "0%") == ["100% Proof"]
    assert await _names(client, world, "e_E") == ["Snake_Eye"]
    assert await _names(client, world, "k\\D") == ["Back\\Door"]


async def test_public_search_never_finds_a_hidden_entity_by_name(client, world, anon) -> None:
    await _entity(client, world, "Don", hidden_from_public=True)
    await _entity(client, world, "Donald", hidden_from_public=True)
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    for q in ("Don", "Donal", "onal"):
        resp = await anon.get(f"/api/public/{world['slug']}/search?q={q}")
        assert resp.json() == [], q


async def test_public_name_match_snippet_hides_hidden_wikilink(client, world, anon) -> None:
    hidden = await _entity(client, world, "Secret Keeper")
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{hidden['id']}", json={"hidden_from_public": True}
    )
    assert resp.status_code == 200
    await _entity(client, world, "Will", body="A friend of [[Secret Keeper]].")
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    resp = await anon.get(f"/api/public/{world['slug']}/search?q=Will")
    assert [r["name"] for r in resp.json()] == ["Will"]
    assert "Secret Keeper" not in resp.text


async def test_public_results_keep_their_order_beside_hidden_entities(client, world, anon) -> None:
    await _entity(client, world, "Scribe", body="The ford, the ford, the ford.")
    await _entity(client, world, "Old Ford")
    await _entity(client, world, "Fordham", hidden_from_public=True)
    await _entity(client, world, "Ford")
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    resp = await anon.get(f"/api/public/{world['slug']}/search?q=ford")
    assert [r["name"] for r in resp.json()] == ["Ford", "Old Ford", "Scribe"]
