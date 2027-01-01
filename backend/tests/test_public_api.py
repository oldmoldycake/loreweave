import io
import uuid

import httpx
from PIL import Image
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.worker import generate_thumbnail


def _png(size=(64, 64), color=(200, 30, 30)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return buf.getvalue()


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


async def _type_id(client: httpx.AsyncClient, world: dict, key: str = "person") -> str:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    return next(t["id"] for t in types if t["key"] == key)


async def _reference_definition(client: httpx.AsyncClient, world: dict, *, label: str) -> dict:
    """Create a reference-type field definition on the "person" type (the
    type `_entity` above always uses). No `target_entity_type_id` in config
    — any entity in the world is a valid reference target."""
    person = await _type_id(client, world)
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities/types/{person}/fields",
        json={"label": label, "field_type": "reference", "config": {}},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _set_custom_field(
    client: httpx.AsyncClient, world: dict, entity_id: str, field_id: str, value: str
) -> None:
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{entity_id}",
        json={"custom_fields": {field_id: value}},
    )
    assert resp.status_code == 200, resp.text


async def test_a_published_world_shows_its_mood(client, world, anon) -> None:
    await client.patch(f"/api/worlds/{world['id']}", json={"mood": "parchment"})
    await _publish(client, world)
    assert (await anon.get(f"/api/public/{world['slug']}")).json()["mood"] == "parchment"


async def test_public_world_404_until_published(client, world, anon) -> None:
    resp = await anon.get(f"/api/public/{world['slug']}")
    assert resp.status_code == 404
    await _publish(client, world)
    resp = await anon.get(f"/api/public/{world['slug']}")
    assert resp.status_code == 200
    body = resp.json()
    assert body["name"] == "Aria" and body["entity_count"] == 0
    # Task 4: with zero entities, no type has a visible carrier yet.
    assert body["types"] == []

    # Give the world one visible entity per type this test asserts below, so
    # the visible-only `types` filter (Task 4) doesn't hide them — without
    # touching the entity_count==0 assertion above.
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    for key in ("person", "place"):
        type_id = next(t["id"] for t in types if t["key"] == key)
        await _entity(client, world, f"A {key}", entity_type_id=type_id)
    body = (await anon.get(f"/api/public/{world['slug']}")).json()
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


async def test_public_reference_field_resolves_visible_name(client, world, anon) -> None:
    await _publish(client, world)
    target = await _entity(client, world, "Referenced Ally")
    holder = await _entity(client, world, "Holder")
    d = await _reference_definition(client, world, label="Patron")
    await _set_custom_field(client, world, holder["id"], d["id"], target["id"])
    detail = (await anon.get(f"/api/public/{world['slug']}/entities/{holder['slug']}")).json()
    assert detail["custom_fields"] == [
        {"label": "Patron", "field_type": "reference", "value": "Referenced Ally"}
    ]


async def test_public_reference_field_to_hidden_drops_row(client, world, anon) -> None:
    await _publish(client, world)
    target = await _entity(client, world, "Secret Patron")
    holder = await _entity(client, world, "Holder Two")
    d = await _reference_definition(client, world, label="Patron")
    await _set_custom_field(client, world, holder["id"], d["id"], target["id"])
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{target['id']}",
        json={"hidden_from_public": True},
    )
    resp = await anon.get(f"/api/public/{world['slug']}/entities/{holder['slug']}")
    detail = resp.json()
    assert all(f["label"] != "Patron" for f in detail["custom_fields"])
    assert "Secret Patron" not in resp.text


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


_HIDDEN_NAME = "Hidden-Widget-77b1"


async def test_public_search_snippet_hides_hidden_wikilink_reference(client, world, anon) -> None:
    """A visible entity's body wikilinks a hidden entity; searching for a
    term unique to the visible entity must return it without ever
    surfacing the hidden entity's name in the snippet."""
    hidden = await _entity(client, world, _HIDDEN_NAME)
    await _hide(client, world, hidden)
    await _entity(
        client,
        world,
        "Visible Soul",
        body=f"Knows [[{_HIDDEN_NAME}]].",
    )
    await _publish(client, world)

    resp = await anon.get(f"/api/public/{world['slug']}/search?q=visible")
    rows = resp.json()
    assert any(r["name"] == "Visible Soul" for r in rows)
    assert _HIDDEN_NAME not in resp.text


async def test_public_search_hidden_term_query_never_leaks_name(client, world, anon) -> None:
    """Searching the hidden entity's own name (as it appears inside a
    visible entity's prose) must not leak that name anywhere in the
    response, whether or not the visible row is returned."""
    hidden = await _entity(client, world, _HIDDEN_NAME)
    await _hide(client, world, hidden)
    await _entity(client, world, "Visible Soul", body=f"Knows [[{_HIDDEN_NAME}]].")
    await _publish(client, world)

    resp = await anon.get(f"/api/public/{world['slug']}/search?q=hidden")
    assert _HIDDEN_NAME not in resp.text


async def test_public_search_snippet_still_highlights_unrelated_term(client, world, anon) -> None:
    """Sanity: sanitizing hidden wikilinks out of the snippet source must
    not break ordinary highlighting for unrelated visible content."""
    hidden = await _entity(client, world, _HIDDEN_NAME)
    await _hide(client, world, hidden)
    await _entity(
        client,
        world,
        "Bilbo",
        body=f"He once faced a dragon under the mountain, near [[{_HIDDEN_NAME}]].",
    )
    await _publish(client, world)

    rows = (await anon.get(f"/api/public/{world['slug']}/search?q=dragon")).json()
    assert rows and rows[0]["name"] == "Bilbo"
    assert "«dragon»" in rows[0]["snippet"]
    assert _HIDDEN_NAME not in rows[0]["snippet"]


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


async def test_public_entity_relationships_truncated_flag(client, world, anon, monkeypatch) -> None:
    """Finding #24: a hub entity with more ties than the public page cap
    used to truncate the `relationships` list with no signal at all. Pin the
    cap down to 2 (rather than creating 1001 rows) and confirm the response
    now says so via `relationships_truncated`."""
    monkeypatch.setattr("app.api.public.PUBLIC_ENTITY_RELATIONSHIPS_LIMIT", 2)
    await _publish(client, world)
    hub = await _entity(client, world, "Hub")
    spokes = [await _entity(client, world, f"Spoke {i}") for i in range(3)]
    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    rtype_id = next(t["id"] for t in rtypes if t["key"] == "ally-of")
    for spoke in spokes:
        resp = await client.post(
            f"/api/worlds/{world['id']}/relationships",
            json={
                "relationship_type_id": rtype_id,
                "source_entity_id": hub["id"],
                "target_entity_id": spoke["id"],
            },
        )
        assert resp.status_code == 201, resp.text
    detail = (await anon.get(f"/api/public/{world['slug']}/entities/{hub['slug']}")).json()
    assert len(detail["relationships"]) == 2
    assert detail["relationships_truncated"] is True


async def test_public_entity_relationships_truncated_ignores_hidden_ties(
    client, world, anon, monkeypatch
) -> None:
    """Leak guard: `relationships_truncated` must be computed from VISIBLE
    ties only, never the raw (hidden-inclusive) total. Pin the cap to 3 with
    2 visible + 2 hidden ties (raw total 4 > 3, but visible count 2 <= 3) —
    a naive raw-total comparison would wrongly announce truncation, hinting
    that hidden relationships exist even though nothing visible is missing.
    Same hint class graph.py's has_more suppression exists to prevent."""
    monkeypatch.setattr("app.api.public.PUBLIC_ENTITY_RELATIONSHIPS_LIMIT", 3)
    await _publish(client, world)
    hub = await _entity(client, world, "Hub3")
    visible_spokes = [await _entity(client, world, f"Visible Spoke {i}") for i in range(2)]
    hidden_spokes = [await _entity(client, world, f"Hidden Spoke {i}") for i in range(2)]
    for spoke in hidden_spokes:
        await _hide(client, world, spoke)
    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    rtype_id = next(t["id"] for t in rtypes if t["key"] == "ally-of")
    for spoke in [*visible_spokes, *hidden_spokes]:
        resp = await client.post(
            f"/api/worlds/{world['id']}/relationships",
            json={
                "relationship_type_id": rtype_id,
                "source_entity_id": hub["id"],
                "target_entity_id": spoke["id"],
            },
        )
        assert resp.status_code == 201, resp.text
    detail = (await anon.get(f"/api/public/{world['slug']}/entities/{hub['slug']}")).json()
    assert len(detail["relationships"]) == 2
    assert detail["relationships_truncated"] is False


async def test_public_entity_relationships_all_hidden_no_phantom_truncation(
    client, world, anon, monkeypatch
) -> None:
    """Sharpest case of the same leak: 0 visible + many hidden ties must
    render as an ordinary empty list, NOT an empty list plus a truncation
    note — that pairing would announce hidden content exists behind
    "No relationships to show."."""
    monkeypatch.setattr("app.api.public.PUBLIC_ENTITY_RELATIONSHIPS_LIMIT", 2)
    await _publish(client, world)
    hub = await _entity(client, world, "Hub4")
    hidden_spokes = [await _entity(client, world, f"All Hidden Spoke {i}") for i in range(3)]
    for spoke in hidden_spokes:
        await _hide(client, world, spoke)
    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    rtype_id = next(t["id"] for t in rtypes if t["key"] == "ally-of")
    for spoke in hidden_spokes:
        resp = await client.post(
            f"/api/worlds/{world['id']}/relationships",
            json={
                "relationship_type_id": rtype_id,
                "source_entity_id": hub["id"],
                "target_entity_id": spoke["id"],
            },
        )
        assert resp.status_code == 201, resp.text
    detail = (await anon.get(f"/api/public/{world['slug']}/entities/{hub['slug']}")).json()
    assert detail["relationships"] == []
    assert detail["relationships_truncated"] is False


async def test_public_entity_relationships_not_truncated_under_cap(client, world, anon) -> None:
    await _publish(client, world)
    alice = await _entity(client, world, "Alice2")
    bob = await _entity(client, world, "Bob2")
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
    assert resp.status_code == 201, resp.text
    detail = (await anon.get(f"/api/public/{world['slug']}/entities/{alice['slug']}")).json()
    assert detail["relationships_truncated"] is False


async def test_public_entity_backlinks_hide_hidden_source(client, world, anon) -> None:
    await _publish(client, world)
    target = await _entity(client, world, "Target")
    source = await _entity(client, world, "Source Hidden", body="Mentions [[Target]] in passing.")
    await _hide(client, world, source)
    detail = (await anon.get(f"/api/public/{world['slug']}/entities/{target['slug']}")).json()
    assert detail["backlinks"] == []


async def test_public_links_are_those_of_the_texts_that_lead_somewhere(client, world, anon) -> None:
    await _publish(client, world)
    hidden_target = await _entity(client, world, "Hidden Target")
    await _hide(client, world, hidden_target)
    await _entity(client, world, "Sam")
    await _entity(client, world, "The Shire")
    person = await _type_id(client, world)
    fields = {}
    for label, field_type in (("Oath", "markdown"), ("Motto", "text")):
        made = await client.post(
            f"/api/worlds/{world['id']}/entities/types/{person}/fields",
            json={"label": label, "field_type": field_type, "config": {}},
        )
        fields[label] = made.json()["id"]
    await _entity(
        client,
        world,
        "Linker",
        body="[[Linker]] sees [[the\nshire|home]], [[Hidden Target]] and [[Nonexistent Ghost|it]].",
        custom_fields={
            fields["Oath"]: "To [[Sam]] and [[Hidden Target|another]].",
            fields["Motto"]: "No [[markdown|here]]",
        },
    )
    detail = (await anon.get(f"/api/public/{world['slug']}/entities/linker")).json()
    assert detail["body"] == "[[Linker]] sees [[the\nshire|home]], Hidden Target and it."
    assert detail["custom_fields"] == [
        {"label": "Oath", "field_type": "markdown", "value": "To [[Sam]] and another."},
        {"label": "Motto", "field_type": "text", "value": "No [[markdown|here]]"},
    ]
    # Each as the text has it, and none to the page itself: it isn't one for members either.
    assert detail["links"] == [
        {"name": "the shire", "slug": "the-shire"},
        {"name": "Sam", "slug": "sam"},
    ]


async def test_public_pages_look_up_all_their_links_at_once(
    client, world, anon, executed_sql
) -> None:
    await _publish(client, world)
    names = [f"Hobbit {n}" for n in range(20)]
    for name in names:
        await _entity(client, world, name)
    await _entity(client, world, "Few", body="A burrow of [[Hobbit 1]].")
    warren = "A warren of " + ", ".join(f"[[{name}]]" for name in names)
    for name in ("Many", "More"):
        await _entity(client, world, name, body=warren)

    async def queries(path: str) -> int:
        executed_sql.clear()
        resp = await anon.get(f"/api/public/{world['slug']}{path}")
        assert resp.status_code == 200 and resp.json()
        return len(executed_sql)

    assert await queries("/entities/few") == await queries("/entities/many")
    assert await queries("/search?q=burrow") == await queries("/search?q=warren")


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


async def _relate(client: httpx.AsyncClient, world: dict, src_id: str, dst_id: str) -> None:
    types = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    rtype_id = next(t["id"] for t in types if t["key"] == "ally-of")
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": rtype_id,
            "source_entity_id": src_id,
            "target_entity_id": dst_id,
        },
    )
    assert resp.status_code == 201, resp.text


async def test_public_graph_drops_edges_touching_hidden(client, world, anon) -> None:
    await _publish(client, world)
    a = await _entity(client, world, "Alpha")
    b = await _entity(client, world, "Beta")
    h = await _entity(client, world, "Hidden Hub")
    await _relate(client, world, a["id"], b["id"])
    await _relate(client, world, a["id"], h["id"])
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{h['id']}",
        json={"hidden_from_public": True},
    )
    g = (await anon.get(f"/api/public/{world['slug']}/graph/overview")).json()
    names = {n["name"] for n in g["nodes"]}
    assert "Hidden Hub" not in names and {"Alpha", "Beta"} <= names
    assert len(g["edges"]) == 1


async def test_public_timeline_and_media_gate(client, world, anon, active_eras) -> None:
    await _publish(client, world)
    ce = (await active_eras(world["id"]))["CE"]
    await _entity(client, world, "Dated One", start_era_id=ce, start_year=100)
    tl = (await anon.get(f"/api/public/{world['slug']}/timeline")).json()
    assert any(item["name"] == "Dated One" for item in tl["entities"])
    # media on a hidden entity is unreachable
    h = await _entity(client, world, "Hidden Painter")
    files = {"file": ("p.png", _png(), "image/png")}
    up = await client.post(
        f"/api/worlds/{world['id']}/entities/{h['id']}/media",
        files=files,
        data={"media_role": "gallery"},
    )
    assert up.status_code == 201, up.text
    media_id = up.json()["id"]
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{h['id']}",
        json={"hidden_from_public": True},
    )
    resp = await anon.get(f"/api/public/{world['slug']}/media/{media_id}/file")
    assert resp.status_code == 404


async def test_public_graph_root_route_happy_path(client, world, anon) -> None:
    await _publish(client, world)
    a = await _entity(client, world, "Alpha Root")
    b = await _entity(client, world, "Beta Neighbor")
    await _relate(client, world, a["id"], b["id"])
    resp = await anon.get(f"/api/public/{world['slug']}/graph", params={"root": a["id"]})
    assert resp.status_code == 200, resp.text
    g = resp.json()
    assert g["root"] == a["id"]
    names = {n["name"] for n in g["nodes"]}
    assert {"Alpha Root", "Beta Neighbor"} <= names
    assert len(g["edges"]) == 1


async def test_public_graph_hidden_root_404(client, world, anon) -> None:
    await _publish(client, world)
    h = await _entity(client, world, "Hidden Root")
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{h['id']}",
        json={"hidden_from_public": True},
    )
    resp = await anon.get(f"/api/public/{world['slug']}/graph", params={"root": h["id"]})
    assert resp.status_code == 404


async def test_public_graph_missing_root_404(client, world, anon) -> None:
    await _publish(client, world)
    resp = await anon.get(f"/api/public/{world['slug']}/graph", params={"root": str(uuid.uuid4())})
    assert resp.status_code == 404


async def test_public_graph_types_filter_restricts_traversal(client, world, anon) -> None:
    """Mirrors tests/test_graph.py::test_types_filter_restricts_traversal —
    `types` on the public graph route filters by RELATIONSHIP type key (not
    entity type), restricting traversal so a neighbor reachable only via an
    excluded relationship type never enters the induced subgraph."""
    await _publish(client, world)
    frodo = await _entity(client, world, "Frodo")
    shire = await _entity(client, world, "The Shire")
    sam = await _entity(client, world, "Sam")
    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    born_in = next(t["id"] for t in rtypes if t["key"] == "born-in")
    ally_of = next(t["id"] for t in rtypes if t["key"] == "ally-of")
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": born_in,
            "source_entity_id": frodo["id"],
            "target_entity_id": shire["id"],
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": ally_of,
            "source_entity_id": frodo["id"],
            "target_entity_id": sam["id"],
        },
    )
    assert resp.status_code == 201, resp.text

    resp = await anon.get(
        f"/api/public/{world['slug']}/graph",
        params={"root": frodo["id"], "depth": 1, "types": "born-in"},
    )
    assert resp.status_code == 200, resp.text
    g = resp.json()
    assert {n["id"] for n in g["nodes"]} == {frodo["id"], shire["id"]}
    assert sam["id"] not in {n["id"] for n in g["nodes"]}
    assert all(e["type_key"] == "born-in" for e in g["edges"])


async def test_public_timeline_types_filter(client, world, anon, active_eras) -> None:
    """Mirrors tests/test_timeline.py::test_timeline_type_filter — `types`
    on the public timeline route filters by ENTITY type key, excluding
    dated entities of other types entirely."""
    await _publish(client, world)
    ce = (await active_eras(world["id"]))["CE"]
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    event_id = next(t["id"] for t in types if t["key"] == "event")
    person_id = next(t["id"] for t in types if t["key"] == "person")
    await _entity(
        client,
        world,
        "The Sundering",
        entity_type_id=event_id,
        start_era_id=ce,
        start_year=1,
    )
    await _entity(
        client,
        world,
        "Queen Maravel",
        entity_type_id=person_id,
        start_era_id=ce,
        start_year=498,
    )

    resp = await anon.get(f"/api/public/{world['slug']}/timeline", params={"types": ["event"]})
    assert resp.status_code == 200, resp.text
    names = [e["name"] for e in resp.json()["entities"]]
    assert "The Sundering" in names
    assert "Queen Maravel" not in names


async def test_public_timeline_relationships_overlay(client, world, anon, active_eras) -> None:
    await _publish(client, world)
    ce = (await active_eras(world["id"]))["CE"]
    alice = await _entity(client, world, "Rel Alice")
    bree = await _entity(client, world, "Rel Bree")
    types = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    # Has a direction, so that each entity stays at the end it was put at.
    rtype_id = next(t["id"] for t in types if t["key"] == "born-in")
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": rtype_id,
            "source_entity_id": alice["id"],
            "target_entity_id": bree["id"],
            "start_era_id": ce,
            "start_year": 100,
        },
    )
    assert resp.status_code == 201, resp.text

    async def shown() -> list[dict]:
        resp = await anon.get(
            f"/api/public/{world['slug']}/timeline", params={"relationships": "true"}
        )
        return resp.json()["relationships"]

    [rel] = await shown()
    assert (rel["source"]["name"], rel["target"]["name"]) == ("Rel Alice", "Rel Bree")
    assert rel["label"] == "born in"
    assert rel["type_key"] == "born-in"
    assert rel["start_year"] == 100

    # hiding either endpoint removes the relationship from the public overlay
    for end in (alice, bree):
        url = f"/api/worlds/{world['id']}/entities/{end['id']}"
        await client.patch(url, json={"hidden_from_public": True})
        assert await shown() == [], end["name"]
        await client.patch(url, json={"hidden_from_public": False})
    assert len(await shown()) == 1


async def test_public_media_thumb_gate(client, world, anon, database_engine) -> None:
    await _publish(client, world)
    h = await _entity(client, world, "Hidden Sculptor")
    up = await client.post(
        f"/api/worlds/{world['id']}/entities/{h['id']}/media",
        files={"file": ("p.png", _png(), "image/png")},
        data={"media_role": "gallery"},
    )
    assert up.status_code == 201, up.text
    media_id = up.json()["id"]
    sessionmaker = async_sessionmaker(database_engine, expire_on_commit=False)
    await generate_thumbnail({"sessionmaker": sessionmaker}, media_id)

    # visible entity: a ready thumbnail is reachable
    resp = await anon.get(f"/api/public/{world['slug']}/media/{media_id}/thumb")
    assert resp.status_code == 200

    # hidden entity: the same ready thumbnail becomes unreachable
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{h['id']}",
        json={"hidden_from_public": True},
    )
    resp = await anon.get(f"/api/public/{world['slug']}/media/{media_id}/thumb")
    assert resp.status_code == 404
