import uuid

from tests.test_maps import ANA, _png, _upload_map, maps_env  # noqa: F401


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


def _pins_url(world, map_):
    return f"/api/worlds/{world['id']}/maps/{map_['id']}/pins"


async def test_entity_pin_roundtrip_with_enrichment(maps_env):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    frodo = await _mk_entity(client, world)
    resp = await client.post(
        _pins_url(world, map_),
        json={"x": 0.25, "y": 0.75, "entity_id": frodo["id"]},
    )
    assert resp.status_code == 201
    pins = (await client.get(_pins_url(world, map_))).json()
    assert len(pins) == 1
    pin = pins[0]
    assert pin["x"] == 0.25 and pin["y"] == 0.75
    assert pin["entity"]["name"] == "Frodo"
    assert pin["entity"]["slug"] == frodo["slug"]
    assert pin["entity"]["portrait_media_id"] is None
    assert pin["target_map"] is None


async def test_free_and_map_link_pins(maps_env):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    inner = await _mk_map(client, world, name="City")
    free = await client.post(
        _pins_url(world, map_), json={"x": 0.5, "y": 0.5, "label": "Dragon lair"}
    )
    assert free.status_code == 201
    link = await client.post(
        _pins_url(world, map_), json={"x": 0.1, "y": 0.1, "target_map_id": inner["id"]}
    )
    assert link.status_code == 201
    pins = (await client.get(_pins_url(world, map_))).json()
    by_label = {p["label"]: p for p in pins}
    assert by_label["Dragon lair"]["entity"] is None
    linked = next(p for p in pins if p["target_map"] is not None)
    assert linked["target_map"]["name"] == "City"


async def test_pin_validation_matrix(maps_env, bob):  # noqa: F811
    client, _, world = maps_env
    bob_client, _ = bob
    map_ = await _mk_map(client, world)
    # no anchor at all
    resp = await client.post(_pins_url(world, map_), json={"x": 0.5, "y": 0.5})
    assert resp.status_code == 422
    # out-of-range coordinate
    resp = await client.post(_pins_url(world, map_), json={"x": 1.5, "y": 0.5, "label": "nope"})
    assert resp.status_code == 422
    # entity from another world
    assert (await bob_client.post("/api/worlds", json={"name": "Bobland"})).status_code == 201
    bob_world = (await bob_client.get("/api/worlds")).json()[0]
    stranger = await _mk_entity(bob_client, bob_world, name="Stranger")
    resp = await client.post(
        _pins_url(world, map_), json={"x": 0.5, "y": 0.5, "entity_id": stranger["id"]}
    )
    assert resp.status_code == 422
    # self-referential map link
    resp = await client.post(
        _pins_url(world, map_), json={"x": 0.5, "y": 0.5, "target_map_id": map_["id"]}
    )
    assert resp.status_code == 422


async def test_pin_update_move_and_anchor_rules(maps_env):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    frodo = await _mk_entity(client, world)
    pin = (
        await client.post(
            _pins_url(world, map_),
            json={"x": 0.2, "y": 0.2, "entity_id": frodo["id"], "label": "Home"},
        )
    ).json()
    url = f"{_pins_url(world, map_)}/{pin['id']}"
    moved = await client.patch(url, json={"x": 0.9, "y": 0.1})
    assert moved.status_code == 200
    assert moved.json()["x"] == 0.9
    # clearing the entity is fine — the label anchor remains
    cleared = await client.patch(url, json={"entity_id": None})
    assert cleared.status_code == 200
    assert cleared.json()["entity"] is None
    # clearing the LAST anchor is rejected
    assert (await client.patch(url, json={"label": None})).status_code == 422


async def test_pin_label_patch_validation(maps_env):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    frodo = await _mk_entity(client, world)
    pin = (
        await client.post(
            _pins_url(world, map_),
            json={"x": 0.2, "y": 0.2, "entity_id": frodo["id"], "label": "Home"},
        )
    ).json()
    url = f"{_pins_url(world, map_)}/{pin['id']}"
    # An empty string is a schema violation (min_length=1, matching
    # MapPinCreate's twin), not a value the anchor check ever sees — it must
    # not silently produce an anchorless, nameless pin.
    empty = await client.patch(url, json={"label": ""})
    assert empty.status_code == 422
    # Explicit null still clears the label — its own field_validator only
    # guards x/y/hidden_from_public — and the entity anchor keeps the pin
    # valid, so this succeeds.
    cleared = await client.patch(url, json={"label": None})
    assert cleared.status_code == 200
    assert cleared.json()["label"] is None


async def test_pin_cascades(maps_env, database_engine):  # noqa: F811
    from sqlalchemy import text

    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    frodo = await _mk_entity(client, world)
    await client.post(_pins_url(world, map_), json={"x": 0.3, "y": 0.3, "entity_id": frodo["id"]})
    # entity delete kills its pin
    assert (
        await client.delete(f"/api/worlds/{world['id']}/entities/{frodo['id']}")
    ).status_code == 204
    assert (await client.get(_pins_url(world, map_))).json() == []
    # map delete kills remaining pins at the DB level
    await client.post(_pins_url(world, map_), json={"x": 0.4, "y": 0.4, "label": "X"})
    assert (await client.delete(f"/api/worlds/{world['id']}/maps/{map_['id']}")).status_code == 204
    async with database_engine.connect() as conn:
        count = (await conn.execute(text("SELECT count(*) FROM map_pins"))).scalar_one()
    assert count == 0


async def test_entity_reverse_lookup(maps_env):  # noqa: F811
    client, _, world = maps_env
    coast = await _mk_map(client, world, name="Coast")
    city = await _mk_map(client, world, name="City")
    frodo = await _mk_entity(client, world)
    await client.post(_pins_url(world, coast), json={"x": 0.1, "y": 0.2, "entity_id": frodo["id"]})
    await client.post(_pins_url(world, city), json={"x": 0.8, "y": 0.9, "entity_id": frodo["id"]})
    rows = (await client.get(f"/api/worlds/{world['id']}/entities/{frodo['id']}/map-pins")).json()
    assert sorted(r["map"]["name"] for r in rows) == ["City", "Coast"]
    missing = await client.get(f"/api/worlds/{world['id']}/entities/{uuid.uuid4()}/map-pins")
    assert missing.status_code == 404


async def test_pin_role_matrix(maps_env, bob, grant_role):  # noqa: F811
    client, _, world = maps_env
    bob_client, bob_user = bob
    map_ = await _mk_map(client, world)
    await grant_role(world["id"], bob_user["id"], "viewer")
    assert (await bob_client.get(_pins_url(world, map_))).status_code == 200
    resp = await bob_client.post(_pins_url(world, map_), json={"x": 0.5, "y": 0.5, "label": "nope"})
    assert resp.status_code == 403
