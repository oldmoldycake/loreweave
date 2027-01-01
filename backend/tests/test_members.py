import uuid

import httpx
import pytest

from tests.conftest import ANA_USER, BOB_USER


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


async def test_members_list_includes_granted_member(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "viewer")
    members = await _members(client, world)
    assert {(m["display_name"], m["role"]) for m in members} == {
        ("Ana", "owner"),
        ("Bob", "viewer"),
    }
    # Any member may read the list — including a viewer.
    assert (await bob_client.get(f"/api/worlds/{world['id']}/members")).status_code == 200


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


async def test_role_patch_rejects_owner_value(client, world, bob, grant_role) -> None:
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


async def test_non_owner_cannot_manage_members(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    url = f"/api/worlds/{world['id']}/members/{world['owner_id']}"
    assert (await bob_client.patch(url, json={"role": "viewer"})).status_code == 403
    assert (await bob_client.delete(url)).status_code == 403


async def test_unknown_member_404(client, world) -> None:
    url = f"/api/worlds/{world['id']}/members/{uuid.uuid4()}"
    assert (await client.patch(url, json={"role": "viewer"})).status_code == 404
    assert (await client.delete(url)).status_code == 404


async def test_removal_takes_effect_immediately(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    assert (await bob_client.get(f"/api/worlds/{world['id']}")).status_code == 200
    resp = await client.delete(f"/api/worlds/{world['id']}/members/{bob_user['id']}")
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
    resp = await bob_client.delete(f"/api/worlds/{world['id']}/members/{bob_user['id']}")
    assert resp.status_code == 204
    assert (await bob_client.get(f"/api/worlds/{world['id']}")).status_code == 404
    assert len(await _members(client, world)) == 1


@pytest.mark.parametrize("change", ["viewer", "editor", "removed", "leaves", "owner"])
async def test_a_change_withdraws_their_open_invitations(client, world, bob, change) -> None:
    """Bob came in with Dave's invitation and has a new address since."""
    bob_client, bob_user = bob
    other = (await client.post("/api/worlds", json={"name": "Other"})).json()

    async def invite(email: str, to: dict = world) -> dict:
        body = {"email": email, "role": "editor"}
        resp = await client.post(f"/api/worlds/{to['id']}/invitations", json=body)
        assert resp.status_code == 201, resp.text
        return {"token": resp.json()["token"]}

    async def pending(to: dict) -> list[str]:
        rows = await client.get(f"/api/worlds/{to['id']}/invitations")
        return [row["email"] for row in rows.json()]

    to_dave = await invite("dave@example.com")
    assert (await bob_client.post("/api/invitations/accept", json=to_dave)).status_code == 200
    links = [await invite("dave@example.com"), await invite("bob.new@example.com")]
    await invite("carol@example.com")
    await invite("bob.new@example.com", to=other)
    resp = await bob_client.post(
        "/api/auth/email", json={"email": "bob.new@example.com", "password": BOB_USER["password"]}
    )
    assert resp.status_code == 200, resp.text
    assert len(await pending(world)) == 3

    member = f"/api/worlds/{world['id']}/members/{bob_user['id']}"
    if change == "removed":
        resp = await client.delete(member)
    elif change == "leaves":
        resp = await bob_client.delete(member)
    elif change == "owner":
        body = {"user_id": bob_user["id"]}
        resp = await client.post(f"/api/worlds/{world['id']}/transfer", json=body)
    else:
        resp = await client.patch(member, json={"role": change})
    assert resp.status_code in (200, 204), resp.text

    for link in links:
        assert (await bob_client.post("/api/invitations/accept", json=link)).status_code == 404
    lister = bob_client if change == "owner" else client
    rows = await lister.get(f"/api/worlds/{world['id']}/invitations")
    assert [row["email"] for row in rows.json()] == ["carol@example.com"]
    assert await pending(other) == ["bob.new@example.com"]


async def test_handing_over_withdraws_the_old_owners_invitations(client, world, bob) -> None:
    """Ana invited her other address, and then made it the one of her account."""
    bob_client, bob_user = bob
    base = f"/api/worlds/{world['id']}"
    tokens = []
    for email in ("bob@example.com", "ana.new@example.com"):
        resp = await client.post(f"{base}/invitations", json={"email": email, "role": "editor"})
        tokens.append({"token": resp.json()["token"]})
    assert (await bob_client.post("/api/invitations/accept", json=tokens[0])).status_code == 200
    body = {"email": "ana.new@example.com", "password": ANA_USER["password"]}
    assert (await client.post("/api/auth/email", json=body)).status_code == 200
    resp = await client.post(f"{base}/transfer", json={"user_id": bob_user["id"]})
    assert resp.status_code == 200
    assert (await bob_client.get(f"{base}/invitations")).json() == []
    assert (await bob_client.delete(f"{base}/members/{world['owner_id']}")).status_code == 204
    assert (await client.post("/api/invitations/accept", json=tokens[1])).status_code == 404
