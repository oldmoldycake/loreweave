import pytest

from tests.test_graph import _entity, _link


@pytest.fixture
async def web(client, world):
    """Degrees: shire=4 > frodo=2 > sam=1 = eriador=1 > loner=0. The sam/eriador
    tie is broken by name: Eriador < Sam."""
    ids = {
        "frodo": await _entity(client, world, "person", "Frodo"),
        "sam": await _entity(client, world, "person", "Sam"),
        "shire": await _entity(client, world, "place", "The Shire"),
        "eriador": await _entity(client, world, "place", "Eriador"),
        "loner": await _entity(client, world, "person", "Zed the Hermit"),
    }
    await _link(client, world, "born-in", ids["frodo"], ids["shire"])
    await _link(client, world, "born-in", ids["sam"], ids["shire"])
    await _link(client, world, "ally-of", ids["frodo"], ids["shire"])
    await _link(client, world, "located-in", ids["shire"], ids["eriador"])
    return ids


async def _overview(client, world, **params) -> dict:
    resp = await client.get(f"/api/worlds/{world['id']}/graph/overview", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_overview_orders_by_degree_then_name(client, world, web) -> None:
    data = await _overview(client, world, limit=3)
    ids = {n["id"] for n in data["nodes"]}
    # Top 3 by (degree desc, name asc): shire(4), frodo(2), then the sam/eriador
    # tie at 1 goes to Eriador on name.
    assert ids == {web["shire"], web["frodo"], web["eriador"]}
    assert data["truncated"] is True  # 5 entities in world, limit 3
    assert "root" not in data


async def test_overview_includes_induced_edges_and_frontier(client, world, web) -> None:
    data = await _overview(client, world, limit=3)
    pairs = {(e["source"], e["target"]) for e in data["edges"]}
    # Edges among included nodes only.
    assert (web["frodo"], web["shire"]) in pairs
    assert all(e["source"] != web["sam"] and e["target"] != web["sam"] for e in data["edges"])
    by_id = {n["id"]: n for n in data["nodes"]}
    assert by_id[web["shire"]]["has_more"] is True  # sam lies beyond


async def test_overview_fills_quiet_worlds_by_name(client, world) -> None:
    a = await _entity(client, world, "person", "Aria")
    b = await _entity(client, world, "person", "Brix")
    data = await _overview(client, world)
    ids = [n["id"] for n in data["nodes"]]
    assert a in ids and b in ids  # zero-degree entities still appear
    assert data["truncated"] is False
    assert data["edges"] == []


async def test_overview_has_links_typed_in_the_text(client, world, web) -> None:
    url = f"/api/worlds/{world['id']}/entities/{web['loner']}"
    body = "Hides from [[Frodo]] and [[Nobody]] near [[Zed the Hermit]]."
    await client.patch(url, json={"body": body})
    data = await _overview(client, world)
    assert data["mentions"] == [{"source": web["loner"], "target": web["frodo"]}]
    assert len(data["edges"]) == 4  # the Graph page still draws relationships only
    assert web["loner"] not in {n["id"] for n in (await _overview(client, world, limit=2))["nodes"]}
    assert (await _overview(client, world, limit=2))["mentions"] == []


async def test_overview_hidden_from_non_members(client, world, bob) -> None:
    bob_client, _ = bob
    resp = await bob_client.get(f"/api/worlds/{world['id']}/graph/overview")
    assert resp.status_code == 404
