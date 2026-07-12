import httpx
import pytest


async def _entity(client: httpx.AsyncClient, world: dict, key: str, name: str) -> str:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == key)
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def _link(
    client: httpx.AsyncClient, world: dict, type_key: str, source_id: str, target_id: str
) -> None:
    types = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == type_key)
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": type_id,
            "source_entity_id": source_id,
            "target_entity_id": target_id,
        },
    )
    assert resp.status_code == 201, resp.text


@pytest.fixture
async def web(client, world):
    """frodo —born-in→ shire; sam —born-in→ shire; frodo —ally-of— sam;
    shire —located-in→ eriador. Returns name → id."""
    ids = {
        "frodo": await _entity(client, world, "person", "Frodo"),
        "sam": await _entity(client, world, "person", "Sam"),
        "shire": await _entity(client, world, "place", "The Shire"),
        "eriador": await _entity(client, world, "place", "Eriador"),
    }
    await _link(client, world, "born-in", ids["frodo"], ids["shire"])
    await _link(client, world, "born-in", ids["sam"], ids["shire"])
    await _link(client, world, "ally-of", ids["frodo"], ids["sam"])
    await _link(client, world, "located-in", ids["shire"], ids["eriador"])
    return ids


async def _graph(client, world, **params) -> dict:
    resp = await client.get(f"/api/worlds/{world['id']}/graph", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_depth_one_returns_direct_neighborhood(client, world, web) -> None:
    graph = await _graph(client, world, root=web["frodo"], depth=1)
    assert {n["id"] for n in graph["nodes"]} == {web["frodo"], web["sam"], web["shire"]}
    assert graph["truncated"] is False
    # Induced subgraph: sam→shire is included even though BFS found sam and
    # shire independently from frodo.
    edge_pairs = {(e["source"], e["target"]) for e in graph["edges"]}
    assert (web["sam"], web["shire"]) in edge_pairs
    # Labels and arrows come from the type.
    born_in = next(e for e in graph["edges"] if e["type_key"] == "born-in")
    assert born_in["label"] == "born in"
    assert born_in["is_directional"] is True
    ally = next(e for e in graph["edges"] if e["type_key"] == "ally-of")
    assert ally["is_directional"] is False


async def test_has_more_marks_expandable_frontier(client, world, web) -> None:
    graph = await _graph(client, world, root=web["frodo"], depth=1)
    by_id = {n["id"]: n for n in graph["nodes"]}
    assert by_id[web["shire"]]["has_more"] is True   # eriador lies beyond
    assert by_id[web["sam"]]["has_more"] is False    # fully explored


async def test_depth_two_reaches_second_ring(client, world, web) -> None:
    graph = await _graph(client, world, root=web["frodo"], depth=2)
    assert {n["id"] for n in graph["nodes"]} == set(web.values())
    by_id = {n["id"]: n for n in graph["nodes"]}
    assert by_id[web["shire"]]["has_more"] is False


async def test_types_filter_restricts_traversal(client, world, web) -> None:
    graph = await _graph(client, world, root=web["frodo"], depth=1, types="born-in")
    assert {n["id"] for n in graph["nodes"]} == {web["frodo"], web["shire"]}
    assert all(e["type_key"] == "born-in" for e in graph["edges"])


async def test_node_cap_truncates(client, world, web, monkeypatch) -> None:
    monkeypatch.setattr("app.services.graph.NODE_CAP", 2)
    graph = await _graph(client, world, root=web["frodo"], depth=2)
    assert graph["truncated"] is True
    assert len(graph["nodes"]) == 2


async def test_root_must_be_in_world(client, world, web) -> None:
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    resp = await client.get(
        f"/api/worlds/{other['id']}/graph", params={"root": web["frodo"]}
    )
    assert resp.status_code == 404


async def test_non_member_gets_404(client, world, web) -> None:
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/register",
        json={"email": "ben@example.com", "password": "another fine passphrase",
              "display_name": "Ben"},
    )
    resp = await client.get(
        f"/api/worlds/{world['id']}/graph", params={"root": web["frodo"]}
    )
    assert resp.status_code == 404
