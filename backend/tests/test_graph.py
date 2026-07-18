import io

import httpx
import pytest
from PIL import Image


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
    assert by_id[web["shire"]]["has_more"] is True  # eriador lies beyond
    assert by_id[web["sam"]]["has_more"] is False  # fully explored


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
    resp = await client.get(f"/api/worlds/{other['id']}/graph", params={"root": web["frodo"]})
    assert resp.status_code == 404


async def test_non_member_gets_404(client, world, web) -> None:
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/register",
        json={
            "email": "ben@example.com",
            "password": "another fine passphrase",
            "display_name": "Ben",
        },
    )
    resp = await client.get(f"/api/worlds/{world['id']}/graph", params={"root": web["frodo"]})
    assert resp.status_code == 404


async def test_nodes_carry_degree_and_summary(client, world, web) -> None:
    # Give frodo a summary via PATCH (entities were created without one).
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{web['frodo']}",
        json={"summary": "Ring-bearer of the Shire"},
    )
    assert resp.status_code == 200, resp.text
    graph = await _graph(client, world, root=web["frodo"], depth=2)
    by_id = {n["id"]: n for n in graph["nodes"]}
    # Degree is the TOTAL in-world relationship count, independent of filters:
    # frodo: born-in + ally-of = 2; shire: 2x born-in + located-in = 3.
    assert by_id[web["frodo"]]["degree"] == 2
    assert by_id[web["shire"]]["degree"] == 3
    assert by_id[web["frodo"]]["summary"] == "Ring-bearer of the Shire"
    assert by_id[web["sam"]]["summary"] == ""
    # No portraits uploaded: null id, not ready.
    assert by_id[web["frodo"]]["portrait_media_id"] is None
    assert by_id[web["frodo"]]["portrait_thumb_ready"] is False


async def test_degree_ignores_type_filter(client, world, web) -> None:
    graph = await _graph(client, world, root=web["frodo"], depth=1, types="ally-of")
    by_id = {n["id"]: n for n in graph["nodes"]}
    assert by_id[web["frodo"]]["degree"] == 2  # not 1


async def test_node_carries_portrait_when_present(client, world, web) -> None:
    # Reuse the established media-upload pattern from tests/test_media.py
    # (multipart upload against the media endpoint; the suite's storage/jobs
    # seams make this work without a live worker). Upload a portrait for frodo,
    # then assert the graph node carries it.
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), (200, 30, 30)).save(buf, format="PNG")
    png_bytes = buf.getvalue()
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities/{web['frodo']}/media",
        files={"file": ("frodo.png", io.BytesIO(png_bytes), "image/png")},
        data={"media_role": "portrait"},
    )
    assert resp.status_code == 201, resp.text
    media_id = resp.json()["id"]
    graph = await _graph(client, world, root=web["frodo"], depth=1)
    frodo = next(n for n in graph["nodes"] if n["id"] == web["frodo"])
    assert frodo["portrait_media_id"] == media_id
    # thumb_status is 'pending' until the worker runs — not ready in tests.
    assert frodo["portrait_thumb_ready"] is False
