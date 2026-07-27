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
