"""One world, one hidden entity, distinctive private markers — swept across
every public endpoint. If any marker ever appears in a public response body,
a schema or filter regressed.

Adapted from the task-6 brief against the real code:
- MEMBER_EMAIL matches ANA_USER["email"] in conftest.py verbatim.
- The bare `/graph` route requires a `root` query param with no default
  (see app/api/public.py::public_graph), so PUBLIC_PATHS carries a
  `{visible_id}` placeholder resolved after `_setup` creates the entities,
  rather than a literal `/graph`.
- Dated entities require `start_era_id` alongside `start_year`
  (app/services/dates.py::completeness_error), so `_setup` pulls the
  active calendar's CE era via the `active_eras` fixture, mirroring
  test_public_api.py's dated-entity idiom.
- `_setup` also relates the visible entity to the hidden one (not just a
  wikilink) so the graph-metadata test below can exercise degree/has_more
  filtering on a real edge — verified this doesn't change any marker-sweep
  assertion (relationships to a hidden `other` are already dropped from the
  public entity detail's `relationships` list; the edge is dropped from
  graph/overview and the graph root route for the same reason).
"""

import pytest
from sqlalchemy import text

from tests.test_covers import _upload_cover
from tests.test_maps import _upload_map

DEV_NOTE = "SECRET-DEV-NOTE-93af"
HIDDEN_NAME = "Hidden-Widget-77b1"
MEMBER_EMAIL = "ana@example.com"  # ANA_USER["email"] in conftest.py


async def _relate(client, world, src_id, dst_id) -> None:
    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    rtype_id = next(t["id"] for t in rtypes if t["key"] == "ally-of")
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": rtype_id,
            "source_entity_id": src_id,
            "target_entity_id": dst_id,
        },
    )
    assert resp.status_code == 201, resp.text


async def _setup(client, world, active_eras) -> dict:
    ce = (await active_eras(world["id"]))["CE"]
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    vis = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={
            "entity_type_id": person,
            "name": "Visible Soul",
            "body": f"Knows [[{HIDDEN_NAME}]].",
            "dev_notes": DEV_NOTE,
            "start_era_id": ce,
            "start_year": 10,
        },
    )
    hid = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={
            "entity_type_id": person,
            "name": HIDDEN_NAME,
            "start_era_id": ce,
            "start_year": 20,
        },
    )
    assert vis.status_code == 201 and hid.status_code == 201
    vis, hid = vis.json(), hid.json()
    await _relate(client, world, vis["id"], hid["id"])
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{hid['id']}",
        json={"hidden_from_public": True},
    )
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    return {"visible": vis, "hidden": hid}


PUBLIC_PATHS = [
    "",
    "/entities",
    "/entities/visible-soul",
    "/search?q=visible",
    "/search?q=hidden",
    "/graph/overview",
    "/graph?root={visible_id}",
    "/timeline",
]


@pytest.mark.parametrize("path", PUBLIC_PATHS)
async def test_no_private_markers_leak(client, world, anon, active_eras, path) -> None:
    setup = await _setup(client, world, active_eras)
    resolved = path.format(visible_id=setup["visible"]["id"])
    resp = await anon.get(f"/api/public/{world['slug']}{resolved}")
    assert resp.status_code == 200, (path, resp.text)
    text = resp.text
    assert DEV_NOTE not in text, path
    assert MEMBER_EMAIL not in text, path
    if path != "/entities/visible-soul":
        assert HIDDEN_NAME not in text, path
    else:
        # the body text itself may mention the name; the LINK must be dead
        detail = resp.json()
        row = next(link for link in detail["links"] if link["name"] == HIDDEN_NAME)
        assert row["slug"] is None
        assert HIDDEN_NAME not in [b["name"] for b in detail["backlinks"]]
        assert HIDDEN_NAME not in [r["other"]["name"] for r in detail["relationships"]]


@pytest.mark.parametrize("path", PUBLIC_PATHS)
async def test_everything_404s_when_unpublished(client, world, anon, active_eras, path) -> None:
    setup = await _setup(client, world, active_eras)
    resolved = path.format(visible_id=setup["visible"]["id"])
    await client.patch(f"/api/worlds/{world['id']}", json={"published": False})
    resp = await anon.get(f"/api/public/{world['slug']}{resolved}")
    assert resp.status_code == 404, path


async def test_overview_degree_and_has_more_ignore_hidden_ties(
    client, world, anon, active_eras
) -> None:
    """Pins Task 3's fix at the public HTTP layer: a visible node's
    `/graph/overview` degree must count only ties to OTHER VISIBLE entities
    — not the tie to the hidden entity that never appears as a node — and
    `has_more` must stay false when the only unexpanded tie leads to a
    hidden entity. A dangling "there's more" affordance pointing at nothing
    would itself leak that hidden content exists."""
    setup = await _setup(client, world, active_eras)
    visible = setup["visible"]

    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    friend = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": person, "name": "Visible Friend"},
    )
    assert friend.status_code == 201, friend.text
    friend = friend.json()
    await _relate(client, world, visible["id"], friend["id"])

    g = (await anon.get(f"/api/public/{world['slug']}/graph/overview")).json()
    names = {n["name"] for n in g["nodes"]}
    assert names == {"Visible Soul", "Visible Friend"}
    node = next(n for n in g["nodes"] if n["id"] == visible["id"])
    assert node["degree"] == 1  # the visible-hidden tie from _setup must not count
    assert node["has_more"] is False  # nor announce that a hidden tie exists
    assert len(g["edges"]) == 1


async def test_overview_ranking_ignores_hidden_ties(client, world, anon) -> None:
    """Pins Finding 1: `/graph/overview`'s top-N SELECTION/ORDER must be
    driven by the same both-endpoints-visible degree as the DISPLAYED
    degree (already fixed for `_node_payloads` above) — not a raw
    relationship count that includes ties to hidden entities. A(visible)
    has only hidden ties (real public degree 0) while B/C(visible) each
    have one real visible tie to each other (public degree 1); A must not
    outrank B or C for a slot in a small-limit overview."""
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")

    async def _entity(name: str) -> str:
        resp = await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": name},
        )
        assert resp.status_code == 201, resp.text
        return resp.json()["id"]

    a = await _entity("A Hoarder")
    b = await _entity("B Friend")
    c = await _entity("C Friend")
    await _entity("D Loner")
    h1 = await _entity("Hidden One")
    h2 = await _entity("Hidden Two")

    await _relate(client, world, a, h1)
    await _relate(client, world, a, h2)
    await _relate(client, world, b, c)
    for hidden_id in (h1, h2):
        await client.patch(
            f"/api/worlds/{world['id']}/entities/{hidden_id}",
            json={"hidden_from_public": True},
        )
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})

    g = (await anon.get(f"/api/public/{world['slug']}/graph/overview?limit=2")).json()
    ids = {n["id"] for n in g["nodes"]}
    assert ids == {b, c}, ids
    assert a not in ids  # A's only ties are hidden; must not outrank B/C for a slot


async def test_an_entity_can_start_hidden(client, world) -> None:
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    made = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": types[0]["id"], "name": "Secret", "hidden_from_public": True},
    )
    assert made.json()["hidden_from_public"] is True
    public = await client.get(f"/api/public/{world['slug']}/entities")
    assert public.status_code == 200
    assert "Secret" not in public.text


async def test_public_overview_has_no_text_links(client, world, anon, active_eras) -> None:
    """Visitors don't get `mentions` yet; _setup's visible entity links to
    the hidden one in its text."""
    await _setup(client, world, active_eras)
    resp = await anon.get(f"/api/public/{world['slug']}/graph/overview")
    assert resp.status_code == 200
    assert "mentions" not in resp.json()


HIDDEN_TYPE_NAME = "Hidden-Type-4c9e"


async def test_hidden_only_type_absent_from_public_world(client, world, anon, active_eras) -> None:
    """A type carried solely by a hidden entity must not appear in the
    public world payload's `types` list — same leak class as tags."""
    await _setup(client, world, active_eras)
    # EntityTypeCreate has no `key` field (server derives it from `name` via
    # svc.unique_entity_type_key) — payload adapted from the brief's guess
    # to match app/schemas/entity_type.py.
    created = await client.post(
        f"/api/worlds/{world['id']}/entities/types",
        json={"name": HIDDEN_TYPE_NAME, "icon": "eye-off", "color": "#334455"},
    )
    assert created.status_code == 201, created.text
    lurker = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": created.json()["id"], "name": "Lurker"},
    )
    assert lurker.status_code == 201, lurker.text
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{lurker.json()['id']}",
        json={"hidden_from_public": True},
    )
    body = (await anon.get(f"/api/public/{world['slug']}")).json()
    names = {t["name"] for t in body["types"]}
    assert HIDDEN_TYPE_NAME not in names
    assert "Person" in names or any(t["key"] == "person" for t in body["types"])


PIN_X = 0.417  # distinctive JSON literal; must not survive into the public payload


async def test_hidden_entity_pin_leaks_nothing_via_maps(client, world, anon, active_eras) -> None:
    """Same marker-leak sweep as test_no_private_markers_leak, extended to
    the maps sub-surface Task 5 adds: a hidden entity's pin must vanish its
    name, its slug, AND its coordinate — a bare x/y surviving with no name
    attached would still let a scraper diff snapshots and infer where the
    secret sits."""
    setup = await _setup(client, world, active_eras)
    hidden = setup["hidden"]
    map_resp = await _upload_map(client, world)
    assert map_resp.status_code == 201, map_resp.text
    map_ = map_resp.json()
    pin = await client.post(
        f"/api/worlds/{world['id']}/maps/{map_['id']}/features",
        json={"kind": "pin", "geometry": {"x": PIN_X, "y": 0.5}, "entity_id": hidden["id"]},
    )
    assert pin.status_code == 201, pin.text
    resp = await anon.get(f"/api/public/{world['slug']}/maps/{map_['id']}/features")
    assert resp.status_code == 200
    text = resp.text
    assert HIDDEN_NAME not in text
    assert hidden["slug"] not in text
    assert str(PIN_X) not in text


async def test_cover_additive_field_leaks_no_keys(
    client, world, anon, active_eras, database_engine
):
    """PublicWorldOut's additive cover fields are a STATUS and a version only —
    the storage keys (and the {rev} they carry) must never reach the public
    payload. Runs the full _setup marker sweep with a cover present, then
    confirms the key layout and private markers stay out of the world root."""
    await _setup(client, world, active_eras)  # publishes + private markers
    await _upload_cover(client, world)
    async with database_engine.connect() as conn:
        object_key = (
            await conn.execute(
                text("SELECT cover_object_key FROM worlds WHERE id = :i"), {"i": world["id"]}
            )
        ).scalar_one()
    resp = await anon.get(f"/api/public/{world['slug']}")
    assert resp.status_code == 200
    body = resp.json()
    assert body["cover_status"] == "pending"
    assert "cover_object_key" not in body and "cover_thumb_key" not in body
    assert object_key not in resp.text
    assert object_key.split("/")[-2] not in resp.text  # the {rev}, in the version either
    assert DEV_NOTE not in resp.text and MEMBER_EMAIL not in resp.text


async def test_unpublishing_closes_map_routes(client, world, anon) -> None:
    """publish -> features reachable -> unpublish -> same URL 404s. Mirrors
    test_everything_404s_when_unpublished for the maps sub-surface, which
    PUBLIC_PATHS predates and doesn't cover."""
    map_ = (await _upload_map(client, world)).json()
    assert (
        await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    ).status_code == 200
    url = f"/api/public/{world['slug']}/maps/{map_['id']}/features"
    assert (await anon.get(url)).status_code == 200
    assert (
        await client.patch(f"/api/worlds/{world['id']}", json={"published": False})
    ).status_code == 200
    assert (await anon.get(url)).status_code == 404


REGION_X = 0.4173  # distinctive JSON literal; must not survive into the public payload


async def test_hidden_entity_region_leaks_neither_name_nor_geometry(
    client, world, anon, active_eras
):
    """A hidden nation's territory must take its GEOMETRY with it. A bare ring
    surviving with no name attached still tells a scraper where the secret sits
    — and unlike a pin, a border outlines it."""
    setup = await _setup(client, world, active_eras)
    map_ = (await _upload_map(client, world)).json()
    resp = await client.post(
        f"/api/worlds/{world['id']}/maps/{map_['id']}/features",
        json={
            "kind": "region",
            "geometry": {"rings": [[[REGION_X, 0.1], [0.9, 0.1], [0.9, 0.9]]]},
            "entity_id": setup["hidden"]["id"],
        },
    )
    assert resp.status_code == 201, resp.text
    public = await anon.get(f"/api/public/{world['slug']}/maps/{map_['id']}/features")
    assert public.status_code == 200
    assert public.json() == []
    assert HIDDEN_NAME not in public.text
    assert setup["hidden"]["slug"] not in public.text
    assert str(REGION_X) not in public.text


async def test_hidden_group_and_hidden_flag_both_remove_features(client, world, anon, active_eras):
    await _setup(client, world, active_eras)
    map_ = (await _upload_map(client, world)).json()
    secret_group = (
        await client.post(
            f"/api/worlds/{world['id']}/map-groups",
            json={"name": "GM only", "hidden_from_public": True},
        )
    ).json()
    url = f"/api/worlds/{world['id']}/maps/{map_['id']}/features"
    assert (
        await client.post(
            url,
            json={
                "kind": "label",
                "geometry": {"x": 0.5, "y": 0.5},
                "label": "Grouped secret",
                "group_id": secret_group["id"],
            },
        )
    ).status_code == 201
    assert (
        await client.post(
            url,
            json={
                "kind": "label",
                "geometry": {"x": 0.6, "y": 0.6},
                "label": "Flagged secret",
                "hidden_from_public": True,
            },
        )
    ).status_code == 201
    assert (
        await client.post(
            url,
            json={"kind": "label", "geometry": {"x": 0.7, "y": 0.7}, "label": "Public landmark"},
        )
    ).status_code == 201

    resp = await anon.get(f"/api/public/{world['slug']}/maps/{map_['id']}/features")
    assert [f["label"] for f in resp.json()] == ["Public landmark"]
    assert "Grouped secret" not in resp.text and "Flagged secret" not in resp.text
    # the group itself never appears in the legend either
    assert "GM only" not in (await anon.get(f"/api/public/{world['slug']}/map-groups")).text


async def test_public_feature_payload_carries_no_private_markers(client, world, anon, active_eras):
    """dev_notes, the member's email and the uploader id must not ride along on
    the feature or group payloads — the schemas are allowlists, and this is the
    assertion that keeps them honest."""
    setup = await _setup(client, world, active_eras)
    map_ = (await _upload_map(client, world)).json()
    group = (
        await client.post(f"/api/worlds/{world['id']}/map-groups", json={"name": "Political"})
    ).json()
    assert (
        await client.post(
            f"/api/worlds/{world['id']}/maps/{map_['id']}/features",
            json={
                "kind": "pin",
                "geometry": {"x": 0.3, "y": 0.3},
                "entity_id": setup["visible"]["id"],
                "group_id": group["id"],
            },
        )
    ).status_code == 201
    for path in (f"/maps/{map_['id']}/features", "/map-groups"):
        resp = await anon.get(f"/api/public/{world['slug']}{path}")
        assert resp.status_code == 200, path
        assert DEV_NOTE not in resp.text, path
        assert MEMBER_EMAIL not in resp.text, path
        assert "uploader" not in resp.text, path
        assert "hidden_from_public" not in resp.text, path


async def test_deleting_a_hidden_group_does_not_publish_its_features(
    client, world, anon, active_eras
):
    """ON DELETE SET NULL turns 'grouped, therefore hidden' into 'ungrouped,
    therefore visible'. Deleting the group must carry the hiding down onto the
    features instead of dropping it on the floor."""
    await _setup(client, world, active_eras)
    map_ = (await _upload_map(client, world)).json()
    group = (
        await client.post(
            f"/api/worlds/{world['id']}/map-groups",
            json={"name": "GM only", "hidden_from_public": True},
        )
    ).json()
    url = f"/api/worlds/{world['id']}/maps/{map_['id']}/features"
    assert (
        await client.post(
            url,
            json={
                "kind": "region",
                "geometry": {"rings": [[[0.11, 0.11], [0.9, 0.1], [0.9, 0.9]]]},
                "label": "Cult stronghold",
                "group_id": group["id"],
            },
        )
    ).status_code == 201

    public_url = f"/api/public/{world['slug']}/maps/{map_['id']}/features"
    assert (await anon.get(public_url)).json() == []

    assert (
        await client.delete(f"/api/worlds/{world['id']}/map-groups/{group['id']}")
    ).status_code == 204

    after = await anon.get(public_url)
    assert after.json() == []
    assert "Cult stronghold" not in after.text
    assert "0.11" not in after.text  # geometry leaks even without the label
    # and the map's advertised feature count must not jump either
    listed = (await anon.get(f"/api/public/{world['slug']}/maps")).json()
    assert [m["feature_count"] for m in listed] == [0]

    # The feature survives, ungrouped but now individually hidden.
    private = (await client.get(f"/api/worlds/{world['id']}/maps/{map_['id']}/features")).json()
    assert len(private) == 1
    assert private[0]["group_id"] is None
    assert private[0]["hidden_from_public"] is True


async def test_unpublishing_closes_the_group_route(client, world, anon):
    await client.post(f"/api/worlds/{world['id']}/map-groups", json={"name": "Political"})
    assert (
        await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    ).status_code == 200
    url = f"/api/public/{world['slug']}/map-groups"
    assert (await anon.get(url)).status_code == 200
    assert (
        await client.patch(f"/api/worlds/{world['id']}", json={"published": False})
    ).status_code == 200
    assert (await anon.get(url)).status_code == 404


async def test_public_legend_omits_groups_with_no_visible_features(
    client, world, anon, active_eras
):
    """A group name is a secret in its own right. 'Cult of the Drowned God' must
    not appear in the legend just because the group row itself is unflagged."""
    await _setup(client, world, active_eras)
    map_ = (await _upload_map(client, world)).json()
    groups_url = f"/api/worlds/{world['id']}/map-groups"
    empty = (await client.post(groups_url, json={"name": "Cult of the Drowned God"})).json()
    all_hidden = (await client.post(groups_url, json={"name": "Assassin routes"})).json()
    used = (await client.post(groups_url, json={"name": "Political"})).json()

    url = f"/api/worlds/{world['id']}/maps/{map_['id']}/features"
    assert (
        await client.post(
            url,
            json={
                "kind": "label",
                "geometry": {"x": 0.4, "y": 0.4},
                "label": "Safehouse",
                "group_id": all_hidden["id"],
                "hidden_from_public": True,
            },
        )
    ).status_code == 201
    assert (
        await client.post(
            url,
            json={
                "kind": "label",
                "geometry": {"x": 0.5, "y": 0.5},
                "label": "Kingdom",
                "group_id": used["id"],
            },
        )
    ).status_code == 201

    resp = await anon.get(f"/api/public/{world['slug']}/map-groups")
    assert resp.status_code == 200
    assert [g["name"] for g in resp.json()] == ["Political"]
    assert "Cult of the Drowned God" not in resp.text
    assert "Assassin routes" not in resp.text
    assert empty["id"] not in resp.text
