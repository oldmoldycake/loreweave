from app.services.dates import DATE_FIELDS
from tests.test_map_features import _features_url, _mk_entity, _mk_map
from tests.test_maps import _png, _upload_map, maps_env  # noqa: F401


async def _published(client, world):
    resp = await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    assert resp.status_code == 200
    return resp.json()["slug"]


async def _setup(client, world):
    """map + visible-entity pin + hidden-entity pin + hidden feature + free
    label feature."""
    map_ = await _mk_map(client, world)
    frodo = await _mk_entity(client, world, name="Frodo")
    gollum = await _mk_entity(client, world, name="Gollum")
    assert (
        await client.patch(
            f"/api/worlds/{world['id']}/entities/{gollum['id']}",
            json={"hidden_from_public": True},
        )
    ).status_code == 200
    await client.post(
        _features_url(world, map_),
        json={"kind": "pin", "geometry": {"x": 0.1, "y": 0.1}, "entity_id": frodo["id"]},
    )
    await client.post(
        _features_url(world, map_),
        json={"kind": "pin", "geometry": {"x": 0.2, "y": 0.2}, "entity_id": gollum["id"]},
    )
    await client.post(
        _features_url(world, map_),
        json={
            "kind": "pin",
            "geometry": {"x": 0.3, "y": 0.3},
            "label": "Secret vault",
            "hidden_from_public": True,
        },
    )
    await client.post(
        _features_url(world, map_),
        json={"kind": "pin", "geometry": {"x": 0.4, "y": 0.4}, "label": "Old mill"},
    )
    return map_


async def test_public_maps_require_published_world(maps_env, anon):  # noqa: F811
    client, _, world = maps_env
    map_ = await _setup(client, world)
    slug = world["slug"]
    for url in (
        f"/api/public/{slug}/maps",
        f"/api/public/{slug}/maps/{map_['id']}",
        f"/api/public/{slug}/maps/{map_['id']}/features",
        f"/api/public/{slug}/maps/{map_['id']}/render",
        f"/api/public/{slug}/maps/{map_['id']}/thumb",
    ):
        assert (await anon.get(url)).status_code == 404, url


async def test_public_features_filter_hidden(maps_env, anon):  # noqa: F811
    client, _, world = maps_env
    map_ = await _setup(client, world)
    slug = await _published(client, world)
    maps = (await anon.get(f"/api/public/{slug}/maps")).json()
    assert [m["id"] for m in maps] == [map_["id"]]
    resp = await anon.get(f"/api/public/{slug}/maps/{map_['id']}/features")
    assert resp.status_code == 200
    text = resp.text
    assert "Gollum" not in text and "Secret vault" not in text
    features = resp.json()
    labels_or_names = {f["label"] or (f["entity"] or {}).get("name") for f in features}
    assert labels_or_names == {"Frodo", "Old mill"}
    for feature in features:
        assert set(feature) == {
            "id",
            "kind",
            "label",
            "geometry",
            "style",
            "group_id",
            "entity",
            "target_map_id",
            *DATE_FIELDS,
        }


async def test_get_public_map_counts_visible_features(maps_env, anon):  # noqa: F811
    client, _, world = maps_env
    map_ = await _setup(client, world)  # 2 visible features (Frodo, Old mill), 2 dropped
    slug = await _published(client, world)
    resp = await anon.get(f"/api/public/{slug}/maps/{map_['id']}")
    assert resp.status_code == 200
    body = resp.json()
    assert body["feature_count"] == 2
    assert set(body) == {
        "id",
        "name",
        "sort_order",
        "image_status",
        "image_version",
        "width",
        "height",
        "feature_count",
    }
    # And the list route agrees numerically:
    maps = (await anon.get(f"/api/public/{slug}/maps")).json()
    assert maps[0]["feature_count"] == 2


async def test_public_media_path_classifier():
    from app.main import _is_public_media_path

    assert _is_public_media_path("/api/public/aria/media/123/thumb")
    assert _is_public_media_path("/api/public/aria/maps/123/render")
    assert _is_public_media_path("/api/public/aria/maps/123/thumb")
    assert _is_public_media_path("/api/public/aria/cover")
    assert _is_public_media_path("/api/public/aria/cover/thumb")
    assert not _is_public_media_path("/api/public/aria/maps/123/features")
    assert not _is_public_media_path("/api/public/aria/maps")
    assert not _is_public_media_path("/api/public/maps/entities")  # world slug "maps"
    assert not _is_public_media_path("/api/public/media/maps")  # world slug "media"
    # World slug "cover" hitting a non-cover resource must NOT be misclassified.
    assert not _is_public_media_path("/api/public/cover/entities")
    assert not _is_public_media_path("/api/public/cover")  # world root, not the cover resource


async def test_public_groups_drop_hidden_and_their_features(maps_env, anon):  # noqa: F811
    """Three visibility rules, not two: a feature is public only when it, its
    linked entity, AND its group are all visible. A hidden 'GM only' group is
    the natural way to hide a whole layer at once."""
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    groups_url = f"/api/worlds/{world['id']}/map-groups"
    political = (
        await client.post(groups_url, json={"name": "Political", "color": "#c94f4f"})
    ).json()
    secret = (
        await client.post(groups_url, json={"name": "GM only", "hidden_from_public": True})
    ).json()
    url = _features_url(world, map_)
    assert (
        await client.post(
            url,
            json={
                "kind": "region",
                "geometry": {"rings": [[[0.1, 0.1], [0.9, 0.1], [0.9, 0.9]]]},
                "label": "Valdric",
                "group_id": political["id"],
            },
        )
    ).status_code == 201
    assert (
        await client.post(
            url,
            json={
                "kind": "region",
                "geometry": {"rings": [[[0.2, 0.2], [0.8, 0.2], [0.8, 0.8]]]},
                "label": "Cult reach",
                "group_id": secret["id"],
            },
        )
    ).status_code == 201
    slug = await _published(client, world)

    groups = await anon.get(f"/api/public/{slug}/map-groups")
    assert groups.status_code == 200
    assert [g["name"] for g in groups.json()] == ["Political"]
    assert "GM only" not in groups.text
    for group in groups.json():
        assert set(group) == {"id", "name", "color", "fill", "sort_order"}

    features = await anon.get(f"/api/public/{slug}/maps/{map_['id']}/features")
    assert features.status_code == 200
    assert [f["label"] for f in features.json()] == ["Valdric"]
    assert "Cult reach" not in features.text
    # and the map's own visible count agrees
    one = (await anon.get(f"/api/public/{slug}/maps/{map_['id']}")).json()
    assert one["feature_count"] == 1


async def test_public_features_come_back_in_z_order(maps_env, anon):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    url = _features_url(world, map_)
    ring = {"rings": [[[0.1, 0.1], [0.9, 0.1], [0.9, 0.9]]]}
    assert (
        await client.post(
            url, json={"kind": "pin", "geometry": {"x": 0.5, "y": 0.5}, "label": "Town"}
        )
    ).status_code == 201
    assert (
        await client.post(url, json={"kind": "region", "geometry": ring, "label": "Valdric"})
    ).status_code == 201
    slug = await _published(client, world)
    resp = await anon.get(f"/api/public/{slug}/maps/{map_['id']}/features")
    kinds = [f["kind"] for f in resp.json()]
    assert kinds == ["region", "pin"]  # regions behind, pins on top


async def test_free_label_and_map_link_features_reach_the_public(maps_env, anon):  # noqa: F811
    """Spec section 5: only three things are dropped. A feature with no entity
    at all — a bare label, or a drill-down link to a nested map — is ordinary
    published content and must survive."""
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    inner = await _mk_map(client, world, name="City")
    url = _features_url(world, map_)
    assert (
        await client.post(
            url, json={"kind": "label", "geometry": {"x": 0.5, "y": 0.5}, "label": "The Waste"}
        )
    ).status_code == 201
    assert (
        await client.post(
            url,
            json={
                "kind": "pin",
                "geometry": {"x": 0.2, "y": 0.2},
                "target_map_id": inner["id"],
            },
        )
    ).status_code == 201
    slug = await _published(client, world)
    features = (await anon.get(f"/api/public/{slug}/maps/{map_['id']}/features")).json()
    assert {f["label"] for f in features} == {"The Waste", None}
    link = next(f for f in features if f["label"] is None)
    # an id, not a nested map object: the public viewer navigates by id and the
    # map list already names it
    assert link["target_map_id"] == inner["id"]
    assert link["entity"] is None


async def test_public_group_route_requires_published_world(maps_env, anon):  # noqa: F811
    client, _, world = maps_env
    await client.post(f"/api/worlds/{world['id']}/map-groups", json={"name": "Political"})
    assert (await anon.get(f"/api/public/{world['slug']}/map-groups")).status_code == 404


async def test_visitors_get_the_dates(maps_env, anon, active_eras):  # noqa: F811
    client, _, world = maps_env
    map_ = await _mk_map(client, world)
    dates = {"start_era_id": (await active_eras(world["id"]))["CE"], "start_year": 200}
    body = {"kind": "pin", "geometry": {"x": 0.1, "y": 0.1}, "label": "Old mill", **dates}
    assert (await client.post(_features_url(world, map_), json=body)).status_code == 201
    slug = await _published(client, world)
    [feature] = (await anon.get(f"/api/public/{slug}/maps/{map_['id']}/features")).json()
    assert dates.items() <= feature.items()
    assert feature["end_year"] is None
