import uuid

from tests.test_maps import maps_env  # noqa: F401


def _groups_url(world) -> str:
    return f"/api/worlds/{world['id']}/map-groups"


async def test_group_crud_roundtrip(maps_env):  # noqa: F811
    client, _, world = maps_env
    url = _groups_url(world)
    created = await client.post(url, json={"name": "Political", "color": "#c94f4f"})
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["fill"] == "band"  # the spec's default region rendering
    assert body["hidden_from_public"] is False
    assert body["sort_order"] == 0

    second = await client.post(url, json={"name": "Trade", "fill": "none"})
    assert second.status_code == 201
    # sort_order is assigned, not collided
    assert second.json()["sort_order"] == 1

    listed = (await client.get(url)).json()
    assert [g["name"] for g in listed] == ["Political", "Trade"]

    patched = await client.patch(
        f"{url}/{body['id']}", json={"name": "Polities", "fill": "flat", "hidden_from_public": True}
    )
    assert patched.status_code == 200
    assert patched.json() == {
        **body,
        "name": "Polities",
        "fill": "flat",
        "hidden_from_public": True,
    }
    # colour clears back to the neutral token
    cleared = await client.patch(f"{url}/{body['id']}", json={"color": None})
    assert cleared.status_code == 200 and cleared.json()["color"] is None

    assert (await client.delete(f"{url}/{body['id']}")).status_code == 204
    assert [g["name"] for g in (await client.get(url)).json()] == ["Trade"]


async def test_group_validation_and_missing(maps_env):  # noqa: F811
    client, _, world = maps_env
    url = _groups_url(world)
    assert (await client.post(url, json={"name": ""})).status_code == 422
    assert (await client.post(url, json={"name": "X", "color": "red"})).status_code == 422
    assert (await client.post(url, json={"name": "X", "fill": "gradient"})).status_code == 422
    assert (await client.patch(f"{url}/{uuid.uuid4()}", json={"name": "X"})).status_code == 404
    assert (await client.delete(f"{url}/{uuid.uuid4()}")).status_code == 404


async def test_groups_are_world_scoped(maps_env, bob):  # noqa: F811
    """A group is invisible outside its world, and its id is not a handle
    another world can PATCH — world existence is private, so 404."""
    client, _, world = maps_env
    bob_client, _ = bob
    mine = (await client.post(_groups_url(world), json={"name": "Political"})).json()
    assert (await bob_client.post("/api/worlds", json={"name": "Bobland"})).status_code == 201
    bob_world = (await bob_client.get("/api/worlds")).json()[0]
    assert (await bob_client.get(_groups_url(bob_world))).json() == []
    resp = await bob_client.patch(f"{_groups_url(bob_world)}/{mine['id']}", json={"name": "Mine"})
    assert resp.status_code == 404


async def test_group_role_matrix(maps_env, bob, grant_role):  # noqa: F811
    client, _, world = maps_env
    bob_client, bob_user = bob
    group = (await client.post(_groups_url(world), json={"name": "Political"})).json()
    url = _groups_url(world)
    # non-member: 404 everywhere (world existence is private)
    assert (await bob_client.get(url)).status_code == 404
    assert (await bob_client.post(url, json={"name": "Nope"})).status_code == 404
    await grant_role(world["id"], bob_user["id"], "viewer")
    assert (await bob_client.get(url)).status_code == 200
    assert (await bob_client.post(url, json={"name": "Nope"})).status_code == 403
    patched = await bob_client.patch(f"{url}/{group['id']}", json={"name": "Nope"})
    assert patched.status_code == 403
    assert (await bob_client.delete(f"{url}/{group['id']}")).status_code == 403


async def test_explicit_sort_order_zero_is_honoured(maps_env):  # noqa: F811
    """0 is a legal position ('first in the legend'), not 'unset'. The falsy
    test that used to guard this pushed it to the end instead."""
    client, _, world = maps_env
    url = _groups_url(world)
    assert (await client.post(url, json={"name": "Political"})).json()["sort_order"] == 0
    assert (await client.post(url, json={"name": "Trade"})).json()["sort_order"] == 1

    first = await client.post(url, json={"name": "Terrain", "sort_order": 0})
    assert first.status_code == 201
    assert first.json()["sort_order"] == 0

    # omitting the field still auto-assigns past the end
    appended = await client.post(url, json={"name": "Religions"})
    assert appended.json()["sort_order"] == 2
