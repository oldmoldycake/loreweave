import uuid

import httpx


async def _members(client: httpx.AsyncClient, world: dict) -> list[dict]:
    resp = await client.get(f"/api/worlds/{world['id']}/members")
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_owner_listed_with_owner_role(client, world) -> None:
    members = await _members(client, world)
    assert len(members) == 1
    assert members[0]["role"] == "owner"
    assert members[0]["display_name"] == "Ana"
    assert members[0]["user_id"] == world["owner_id"]


async def test_members_list_includes_granted_member(
    client, world, bob, grant_role
) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "viewer")
    members = await _members(client, world)
    assert {(m["display_name"], m["role"]) for m in members} == {
        ("Ana", "owner"),
        ("Bob", "viewer"),
    }
    # Any member may read the list — including a viewer.
    assert (
        await bob_client.get(f"/api/worlds/{world['id']}/members")
    ).status_code == 200


async def test_owner_changes_member_role(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "viewer")
    url = f"/api/worlds/{world['id']}/members/{bob_user['id']}"
    resp = await client.patch(url, json={"role": "editor"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["role"] == "editor"
    # The promotion is live: bob can now write.
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    resp = await bob_client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": person, "name": "Sam"},
    )
    assert resp.status_code == 201, resp.text


async def test_role_patch_rejects_owner_value(
    client, world, bob, grant_role
) -> None:
    _, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "viewer")
    resp = await client.patch(
        f"/api/worlds/{world['id']}/members/{bob_user['id']}",
        json={"role": "owner"},
    )
    assert resp.status_code == 422  # Literal["editor", "viewer"]


async def test_owner_row_is_immutable(client, world) -> None:
    url = f"/api/worlds/{world['id']}/members/{world['owner_id']}"
    assert (await client.patch(url, json={"role": "viewer"})).status_code == 409
    assert (await client.delete(url)).status_code == 409  # can't leave own world


async def test_non_owner_cannot_manage_members(
    client, world, bob, grant_role
) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    url = f"/api/worlds/{world['id']}/members/{world['owner_id']}"
    assert (
        await bob_client.patch(url, json={"role": "viewer"})
    ).status_code == 403
    assert (await bob_client.delete(url)).status_code == 403


async def test_unknown_member_404(client, world) -> None:
    url = f"/api/worlds/{world['id']}/members/{uuid.uuid4()}"
    assert (await client.patch(url, json={"role": "viewer"})).status_code == 404
    assert (await client.delete(url)).status_code == 404


async def test_removal_takes_effect_immediately(
    client, world, bob, grant_role
) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    assert (await bob_client.get(f"/api/worlds/{world['id']}")).status_code == 200
    resp = await client.delete(
        f"/api/worlds/{world['id']}/members/{bob_user['id']}"
    )
    assert resp.status_code == 204
    # No session invalidation involved: require_world_access resolves
    # membership PER REQUEST, so the very next call is already locked out
    # (and sees 404, not 403 — a world's existence is itself private).
    assert (await bob_client.get(f"/api/worlds/{world['id']}")).status_code == 404


async def test_member_can_leave_world(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "viewer")
    # Even a viewer may DELETE THEMSELVES (leave) — the one member write
    # that doesn't need the owner.
    resp = await bob_client.delete(
        f"/api/worlds/{world['id']}/members/{bob_user['id']}"
    )
    assert resp.status_code == 204
    assert (await bob_client.get(f"/api/worlds/{world['id']}")).status_code == 404
    assert len(await _members(client, world)) == 1
