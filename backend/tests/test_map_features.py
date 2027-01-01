"""Feature CRUD across all four kinds. Replaces test_map_pins.py — the /pins
routes are gone with no deprecation alias (self-hosted, pre-2.0)."""

import uuid

from sqlalchemy import text

from tests.test_maps import ANA, _png, _upload_map, maps_env  # noqa: F401

RING = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]]


async def _mk_entity(client, world, name="Frodo"):
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    return (
        await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": name},
        )
    ).json()


async def _mk_map(client, world, name="Coast"):
    return (await _upload_map(client, world, name=name)).json()


async def _mk_group(client, world, name="Political", **over):
    return (
        await client.post(f"/api/worlds/{world['id']}/map-groups", json={"name": name, **over})
    ).json()


def _features_url(world, map_) -> str:
    return f"/api/worlds/{world['id']}/maps/{map_['id']}/features"


async def test_pin_feature_roundtrip_keeps_the_v1_9_enrichment_shape(maps_env):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    frodo = await _mk_entity(client, world)
    resp = await client.post(
        _features_url(world, map_),
        json={"kind": "pin", "geometry": {"x": 0.25, "y": 0.75}, "entity_id": frodo["id"]},
    )
    assert resp.status_code == 201, resp.text
    features = (await client.get(_features_url(world, map_))).json()
    assert len(features) == 1
    feature = features[0]
    assert feature["kind"] == "pin"
    assert feature["geometry"] == {"x": 0.25, "y": 0.75}
    assert feature["style"] == {}
    assert feature["group_id"] is None
    assert feature["entity"]["name"] == "Frodo"
    assert feature["entity"]["slug"] == frodo["slug"]
    assert feature["entity"]["portrait_media_id"] is None
    assert feature["entity"]["portrait_thumb_ready"] is False
    assert feature["target_map"] is None
    assert feature["start_era_id"] is None and feature["end_year"] is None


async def test_all_four_kinds_and_free_and_map_link_features(maps_env):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    inner = await _mk_map(client, world, name="City")
    nation = await _mk_entity(client, world, name="Valdric")
    url = _features_url(world, map_)

    region = await client.post(
        url,
        json={
            "kind": "region",
            "geometry": {"rings": [RING]},
            "entity_id": nation["id"],
            "style": {"color": "#c94f4f", "fill": "band", "stroke": "dashed", "opacity": 0.3},
        },
    )
    path = await client.post(
        url,
        json={
            "kind": "path",
            "geometry": {"pts": [[0.1, 0.1], [0.5, 0.4]]},
            "label": "Salt Road",
            "style": {"width": 3, "arrow": True},
        },
    )
    label = await client.post(
        url, json={"kind": "label", "geometry": {"x": 0.5, "y": 0.5}, "label": "The Waste"}
    )
    link = await client.post(
        url, json={"kind": "pin", "geometry": {"x": 0.2, "y": 0.2}, "target_map_id": inner["id"]}
    )
    for resp in (region, path, label, link):
        assert resp.status_code == 201, resp.text

    features = (await client.get(url)).json()
    # Derived z-order: region -> path -> label -> pin, so pins paint on top.
    assert [f["kind"] for f in features] == ["region", "path", "label", "pin"]
    assert features[0]["style"]["stroke"] == "dashed"
    assert features[1]["geometry"]["pts"] == [[0.1, 0.1], [0.5, 0.4]]
    assert features[3]["target_map"] == {"id": inner["id"], "name": "City"}


async def test_z_order_uses_group_then_feature_sort_order(maps_env):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    back = await _mk_group(client, world, name="Back", sort_order=0)
    front = await _mk_group(client, world, name="Front", sort_order=1)
    url = _features_url(world, map_)
    for name, group_id, sort_order in (
        ("front-region", front["id"], 0),
        ("back-region", back["id"], 0),
        ("back-region-late", back["id"], 5),
    ):
        resp = await client.post(
            url,
            json={
                "kind": "region",
                "geometry": {"rings": [RING]},
                "label": name,
                "group_id": group_id,
                "sort_order": sort_order,
            },
        )
        assert resp.status_code == 201, resp.text
    labels = [f["label"] for f in (await client.get(url)).json()]
    assert labels == ["back-region", "back-region-late", "front-region"]


async def test_geometry_validation_matrix(maps_env):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    url = _features_url(world, map_)
    for body in (
        # wrong shape for the kind
        {"kind": "pin", "geometry": {"rings": [RING]}, "label": "x"},
        {"kind": "region", "geometry": {"x": 0.5, "y": 0.5}, "label": "x"},
        {"kind": "path", "geometry": {"x": 0.5, "y": 0.5}, "label": "x"},
        # coordinate out of [0,1] — map_pins' DB CHECK is gone, so this is the
        # only thing standing between a typo and a pin off the canvas
        {"kind": "pin", "geometry": {"x": 1.5, "y": 0.5}, "label": "x"},
        {"kind": "region", "geometry": {"rings": [[[0, 0], [1, 0], [1, 1.2]]]}, "label": "x"},
        # under-minimum point counts
        {"kind": "path", "geometry": {"pts": [[0.5, 0.5]]}, "label": "x"},
        {"kind": "region", "geometry": {"rings": [[[0, 0], [1, 1]]]}, "label": "x"},
        # malformed rings
        {"kind": "region", "geometry": {"rings": []}, "label": "x"},
        {"kind": "region", "geometry": {"rings": [RING, [[0.2, 0.2]]]}, "label": "x"},
        {"kind": "region", "geometry": {"rings": [[[0, 0], [1, 0], [1, "high"]]]}, "label": "x"},
        # style keys are allowlisted per kind
        {"kind": "pin", "geometry": {"x": 0.5, "y": 0.5}, "label": "x", "style": {"width": 2}},
        {"kind": "region", "geometry": {"rings": [RING]}, "label": "x", "style": {"fill": "haze"}},
        # anchor rule
        {"kind": "pin", "geometry": {"x": 0.5, "y": 0.5}},
        {"kind": "region", "geometry": {"rings": [RING]}},
        # a label feature needs its text
        {"kind": "label", "geometry": {"x": 0.5, "y": 0.5}, "target_map_id": None},
        # unknown kind
        {"kind": "blob", "geometry": {"x": 0.5, "y": 0.5}, "label": "x"},
    ):
        resp = await client.post(url, json=body)
        assert resp.status_code == 422, (body, resp.status_code)


async def test_cross_world_and_self_reference_rejections(maps_env, bob):  # noqa: F811
    client, _, world = maps_env
    bob_client, _ = bob
    map_ = await _mk_map(client, world)
    url = _features_url(world, map_)

    assert (await bob_client.post("/api/worlds", json={"name": "Bobland"})).status_code == 201
    bob_world = (await bob_client.get("/api/worlds")).json()[0]
    stranger = await _mk_entity(bob_client, bob_world, name="Stranger")
    bob_map = await _mk_map(bob_client, bob_world, name="Elsewhere")
    bob_group = await _mk_group(bob_client, bob_world, name="Theirs")

    base = {"kind": "pin", "geometry": {"x": 0.5, "y": 0.5}}
    assert (await client.post(url, json={**base, "entity_id": stranger["id"]})).status_code == 422
    assert (
        await client.post(url, json={**base, "target_map_id": bob_map["id"]})
    ).status_code == 422
    assert (
        await client.post(url, json={**base, "label": "x", "group_id": bob_group["id"]})
    ).status_code == 422
    # self-referential map link
    assert (await client.post(url, json={**base, "target_map_id": map_["id"]})).status_code == 422
    # a map from another world isn't even a valid host
    assert (
        await client.post(_features_url(world, bob_map), json={**base, "label": "x"})
    ).status_code == 404


async def test_patch_explicit_null_convention(maps_env):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    frodo = await _mk_entity(client, world)
    group = await _mk_group(client, world)
    created = await client.post(
        _features_url(world, map_),
        json={
            "kind": "pin",
            "geometry": {"x": 0.2, "y": 0.2},
            "entity_id": frodo["id"],
            "label": "Home",
            "group_id": group["id"],
        },
    )
    assert created.status_code == 201, created.text
    url = f"{_features_url(world, map_)}/{created.json()['id']}"

    moved = await client.patch(url, json={"geometry": {"x": 0.9, "y": 0.1}})
    assert moved.status_code == 200
    assert moved.json()["geometry"] == {"x": 0.9, "y": 0.1}
    # geometry is re-checked against the STORED kind, which the PATCH body
    # cannot carry
    assert (await client.patch(url, json={"geometry": {"rings": [RING]}})).status_code == 422
    assert (await client.patch(url, json={"geometry": {"x": 2, "y": 0.1}})).status_code == 422
    # clearing the group ungroups without touching the anchors
    assert (await client.patch(url, json={"group_id": None})).json()["group_id"] is None
    # clearing one anchor is fine while another remains
    assert (await client.patch(url, json={"entity_id": None})).json()["entity"] is None
    # clearing the LAST anchor is rejected
    assert (await client.patch(url, json={"label": None})).status_code == 422
    # an empty label is a schema violation, not a nameless feature
    assert (await client.patch(url, json={"label": ""})).status_code == 422
    # non-anchor fields reject explicit null outright
    for field in ("geometry", "style", "sort_order", "hidden_from_public"):
        assert (await client.patch(url, json={field: None})).status_code == 422


async def test_patch_cannot_strand_a_label_feature(maps_env):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    frodo = await _mk_entity(client, world)
    created = await client.post(
        _features_url(world, map_),
        json={
            "kind": "label",
            "geometry": {"x": 0.5, "y": 0.5},
            "label": "The Waste",
            "entity_id": frodo["id"],
        },
    )
    url = f"{_features_url(world, map_)}/{created.json()['id']}"
    # the entity anchor would satisfy the generic rule, but a label feature IS
    # its text — clearing it leaves nothing to draw
    assert (await client.patch(url, json={"label": None})).status_code == 422


async def test_cascades(maps_env, database_engine):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    frodo = await _mk_entity(client, world)
    group = await _mk_group(client, world)
    url = _features_url(world, map_)
    await client.post(
        url, json={"kind": "pin", "geometry": {"x": 0.3, "y": 0.3}, "entity_id": frodo["id"]}
    )
    grouped = await client.post(
        url,
        json={
            "kind": "region",
            "geometry": {"rings": [RING]},
            "label": "Valdric",
            "group_id": group["id"],
        },
    )
    assert grouped.status_code == 201, grouped.text

    # entity delete kills its feature
    assert (
        await client.delete(f"/api/worlds/{world['id']}/entities/{frodo['id']}")
    ).status_code == 204
    assert [f["label"] for f in (await client.get(url)).json()] == ["Valdric"]

    # group delete UNGROUPS rather than destroying geometry
    assert (
        await client.delete(f"/api/worlds/{world['id']}/map-groups/{group['id']}")
    ).status_code == 204
    survivors = (await client.get(url)).json()
    assert len(survivors) == 1 and survivors[0]["group_id"] is None

    # map delete kills its features at the DB level
    assert (await client.delete(f"/api/worlds/{world['id']}/maps/{map_['id']}")).status_code == 204
    async with database_engine.connect() as conn:
        count = (await conn.execute(text("SELECT count(*) FROM map_features"))).scalar_one()
    assert count == 0


async def test_deleting_a_map_keeps_the_shapes_that_say_more_than_its_link(
    maps_env,  # noqa: F811
    database_engine,
):
    client, _, world = maps_env
    main = await _mk_map(client, world, name="Main")
    city = await _mk_map(client, world, name="City")
    frodo = await _mk_entity(client, world)
    url = _features_url(world, main)

    async def linked(kind, **anchor) -> str:
        geometry = {"rings": [RING]} if kind == "region" else {"x": 0.5, "y": 0.5}
        body = {"kind": kind, "geometry": geometry, "target_map_id": city["id"], **anchor}
        resp = await client.post(url, json=body)
        assert resp.status_code == 201, resp.text
        return resp.json()["id"]

    labelled = await linked("region", label="Kingdom of X")
    of_entity = await linked("pin", entity_id=frodo["id"])
    entity_and_blank = await linked("pin", entity_id=frodo["id"], label=" ")
    await linked("pin")
    await linked("region")
    await linked("pin", label="   ")
    await linked("pin", label="\t\n")
    empty = await linked("pin", label="x")
    async with database_engine.begin() as conn:  # the API refuses one; older rows may not
        await conn.execute(text("UPDATE map_features SET label = '' WHERE id = :i"), {"i": empty})

    assert (await client.delete(f"/api/worlds/{world['id']}/maps/{city['id']}")).status_code == 204

    left = {f["id"]: f for f in (await client.get(url)).json()}
    assert set(left) == {labelled, of_entity, entity_and_blank}
    assert [f["target_map"] for f in left.values()] == [None, None, None]
    assert left[labelled]["label"] == "Kingdom of X"
    assert left[labelled]["geometry"] == {"rings": [RING]}


async def test_delete_and_missing_ids(maps_env):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    url = _features_url(world, map_)
    created = await client.post(
        url, json={"kind": "pin", "geometry": {"x": 0.5, "y": 0.5}, "label": "Lair"}
    )
    feature_id = created.json()["id"]
    assert (await client.delete(f"{url}/{feature_id}")).status_code == 204
    assert (await client.delete(f"{url}/{feature_id}")).status_code == 404
    assert (await client.patch(f"{url}/{uuid.uuid4()}", json={"label": "x"})).status_code == 404
    missing_map = await client.get(f"/api/worlds/{world['id']}/maps/{uuid.uuid4()}/features")
    assert missing_map.status_code == 404


async def test_entity_reverse_lookup_spans_maps_and_kinds(maps_env):  # noqa: F811
    client, _, world = maps_env
    coast = await _mk_map(client, world, name="Coast")
    city = await _mk_map(client, world, name="City")
    nation = await _mk_entity(client, world, name="Valdric")
    await client.post(
        _features_url(world, coast),
        json={"kind": "region", "geometry": {"rings": [RING]}, "entity_id": nation["id"]},
    )
    await client.post(
        _features_url(world, city),
        json={
            "kind": "pin",
            "geometry": {"x": 0.8, "y": 0.9},
            "entity_id": nation["id"],
            "label": "Capital",
        },
    )
    rows = (
        await client.get(f"/api/worlds/{world['id']}/entities/{nation['id']}/map-features")
    ).json()
    assert sorted((r["map"]["name"], r["kind"]) for r in rows) == [
        ("City", "pin"),
        ("Coast", "region"),
    ]
    assert {r["label"] for r in rows} == {None, "Capital"}
    missing = await client.get(f"/api/worlds/{world['id']}/entities/{uuid.uuid4()}/map-features")
    assert missing.status_code == 404


async def test_role_matrix(maps_env, bob, grant_role):  # noqa: F811
    client, _, world = maps_env
    bob_client, bob_user = bob
    map_ = await _mk_map(client, world)
    url = _features_url(world, map_)
    created = await client.post(
        url, json={"kind": "pin", "geometry": {"x": 0.5, "y": 0.5}, "label": "Lair"}
    )
    feature_id = created.json()["id"]
    body = {"kind": "pin", "geometry": {"x": 0.1, "y": 0.1}, "label": "nope"}

    # non-member: world existence is private
    assert (await bob_client.get(url)).status_code == 404
    assert (await bob_client.post(url, json=body)).status_code == 404

    await grant_role(world["id"], bob_user["id"], "viewer")
    assert (await bob_client.get(url)).status_code == 200
    assert (await bob_client.post(url, json=body)).status_code == 403
    assert (await bob_client.patch(f"{url}/{feature_id}", json={"label": "x"})).status_code == 403
    assert (await bob_client.delete(f"{url}/{feature_id}")).status_code == 403
    assert (
        await bob_client.get(f"/api/worlds/{world['id']}/entities/{uuid.uuid4()}/map-features")
    ).status_code == 404


async def test_create_and_update_return_the_same_enrichment_as_the_list(maps_env):  # noqa: F811
    """The single-feature response must be byte-identical to that feature's
    entry in the list — the whole point of not rebuilding the list is that
    nothing about the payload changes."""
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    other = await _mk_map(client, world, name="Underdark")
    entity = await _mk_entity(client, world, name="Aldenmark")
    group = await _mk_group(client, world)

    url = _features_url(world, map_)
    created = await client.post(
        url,
        json={
            "kind": "region",
            "geometry": {"rings": [[[0.1, 0.1], [0.9, 0.1], [0.9, 0.9]]]},
            "entity_id": entity["id"],
            "group_id": group["id"],
            "target_map_id": other["id"],
        },
    )
    assert created.status_code == 201, created.text
    listed = (await client.get(url)).json()
    assert created.json() == next(f for f in listed if f["id"] == created.json()["id"])

    patched = await client.patch(f"{url}/{created.json()['id']}", json={"label": "Aldenmark"})
    assert patched.status_code == 200
    listed = (await client.get(url)).json()
    assert patched.json() == next(f for f in listed if f["id"] == patched.json()["id"])
    assert patched.json()["entity"]["name"] == "Aldenmark"
    assert patched.json()["target_map"]["name"] == "Underdark"


async def test_oversized_geometry_is_rejected_at_the_route(maps_env):  # noqa: F811
    """The cap has to bite at the HTTP boundary, not just in the pure module."""
    client, _, world = maps_env
    map_ = (await _upload_map(client, world)).json()
    pts = [[i / 40_000, 0.5] for i in range(20_001)]
    resp = await client.post(
        f"/api/worlds/{world['id']}/maps/{map_['id']}/features",
        json={"kind": "path", "geometry": {"pts": pts}, "label": "Too long"},
    )
    assert resp.status_code == 422


async def test_dates_are_stored_changed_cleared_and_listed(maps_env, active_eras):  # noqa: F811
    client, _, world = maps_env
    ce = (await active_eras(world["id"]))["CE"]
    map_, frodo = await _mk_map(client, world), await _mk_entity(client, world)
    url = _features_url(world, map_)
    dates = {
        **{"start_era_id": ce, "start_year": 200, "start_month": None, "start_day": None},
        **{"end_era_id": ce, "end_year": 300, "end_month": 4, "end_day": 5},
    }
    body = {
        "kind": "region",
        "geometry": {"rings": [[[0.1, 0.1], [0.5, 0.1], [0.5, 0.5]]]},
        "entity_id": frodo["id"],
    }
    resp = await client.post(url, json={**body, **dates})
    assert resp.status_code == 201, resp.text
    feature = resp.json()
    assert dates.items() <= feature.items()

    # Other changes leave the dates alone, and one part can change by itself.
    one = f"{url}/{feature['id']}"
    assert dates.items() <= (await client.patch(one, json={"label": "The Shire"})).json().items()
    dates["end_year"] = 310
    assert dates.items() <= (await client.patch(one, json={"end_year": 310})).json().items()
    assert dates.items() <= (await client.get(url)).json()[0].items()
    lookup = f"/api/worlds/{world['id']}/entities/{frodo['id']}/map-features"
    assert dates.items() <= (await client.get(lookup)).json()[0].items()

    cleared = {name: None for name in dates}
    assert cleared.items() <= (await client.patch(one, json=cleared)).json().items()
    # Undated from the start works too.
    assert cleared.items() <= (await client.post(url, json=body)).json().items()


async def test_dates_that_make_no_sense_are_422(maps_env, active_eras):  # noqa: F811
    client, _, world = maps_env
    ce = (await active_eras(world["id"]))["CE"]
    url = _features_url(world, await _mk_map(client, world))
    body = {"kind": "pin", "geometry": {"x": 0.5, "y": 0.5}, "label": "Here"}
    start = {"start_era_id": ce, "start_year": 200}
    resp = await client.post(url, json={**body, **start})
    one = f"{url}/{resp.json()['id']}"
    changed = "The world's calendar has changed — choose the {} date again"
    for bad, message in (
        ({"start_era_id": None}, "start year requires a start era"),
        ({"start_day": 3}, "start day requires a start month"),
        ({"start_month": 13}, "start date: unknown month"),
        ({"start_era_id": str(uuid.uuid4())}, changed.format("start")),
        ({"end_era_id": str(uuid.uuid4()), "end_year": 201}, changed.format("end")),
        ({"end_era_id": ce, "end_year": 199}, "End date precedes start date"),
    ):
        created = await client.post(url, json={**body, **start, **bad})
        patched = await client.patch(one, json=bad)
        for resp in (created, patched):
            assert resp.status_code == 422, (bad, resp.text)
            assert resp.json()["detail"] == message
    assert (await client.patch(one, json={"start_year": 3_000_000_000})).status_code == 422
