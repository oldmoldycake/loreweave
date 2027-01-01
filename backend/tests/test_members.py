import asyncio
import uuid

import httpx
import pytest

from tests.conftest import BOB_USER, rows_held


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


async def test_the_world_is_deleted_while_a_role_change_waits(
    client, world, bob, grant_role, database_engine
) -> None:
    _, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "viewer")
    statement = "DELETE FROM worlds WHERE id = :w"
    async with rows_held(database_engine, statement, w=world["id"]) as until_waiting:
        url = f"/api/worlds/{world['id']}/members/{bob_user['id']}"
        answer = asyncio.create_task(client.patch(url, json={"role": "editor"}))
        await until_waiting(1)
    resp = await answer
    assert (resp.status_code, resp.json()["detail"]) == (404, "World not found")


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


async def _invite(client: httpx.AsyncClient, world: dict, email: str, role: str = "editor") -> dict:
    """Returns what accepting it takes."""
    resp = await client.post(
        f"/api/worlds/{world['id']}/invitations", json={"email": email, "role": role}
    )
    assert resp.status_code == 201, resp.text
    return {"token": resp.json()["token"]}


async def _invited(client: httpx.AsyncClient, world: dict) -> list[str]:
    rows = (await client.get(f"/api/worlds/{world['id']}/invitations")).json()
    return [row["email"] for row in rows]


async def _bob_joins_and_more_are_invited(client, world, bob_client, role: str) -> list[dict]:
    """Bob comes in with Dave's invitation and changes his address. Then Dave,
    Bob's new address and Carol are invited. Returns those invitations."""
    to_dave = await _invite(client, world, "dave@example.com", role)
    assert (await bob_client.post("/api/invitations/accept", json=to_dave)).status_code == 200
    emails = ["dave@example.com", "bob.new@example.com", "carol@example.com"]
    invitations = [await _invite(client, world, email) for email in emails]
    body = {"email": "bob.new@example.com", "password": BOB_USER["password"]}
    resp = await bob_client.post("/api/auth/email", json=body)
    assert resp.status_code == 200, resp.text
    assert await _invited(client, world) == emails
    return invitations


@pytest.mark.parametrize("change", ["viewer", "removed", "leaves"])
async def test_a_lower_role_or_removal_withdraws_their_invitations(
    client, world, bob, change
) -> None:
    bob_client, bob_user = bob
    to_dave, to_bob, to_carol = await _bob_joins_and_more_are_invited(
        client, world, bob_client, "editor"
    )
    other = (await client.post("/api/worlds", json={"name": "Other"})).json()
    await _invite(client, other, "bob.new@example.com")

    member = f"/api/worlds/{world['id']}/members/{bob_user['id']}"
    if change == "viewer":
        resp = await client.patch(member, json={"role": change})
    else:
        resp = await (bob_client if change == "leaves" else client).delete(member)
    assert resp.status_code in (200, 204), resp.text

    for link in (to_dave, to_bob):
        assert (await bob_client.post("/api/invitations/accept", json=link)).status_code == 404
    assert await _invited(client, world) == ["carol@example.com"]
    assert (await client.post("/api/invitations/preview", json=to_carol)).status_code == 200
    assert await _invited(client, other) == ["bob.new@example.com"]


@pytest.mark.parametrize("before", ["viewer", "editor"])
async def test_a_role_that_is_not_lower_withdraws_nothing(client, world, bob, before) -> None:
    """Dave is someone else, whose first invitation Bob happened to use."""
    bob_client, bob_user = bob
    links = await _bob_joins_and_more_are_invited(client, world, bob_client, before)
    member = f"/api/worlds/{world['id']}/members/{bob_user['id']}"
    resp = await client.patch(member, json={"role": "editor"})
    assert (resp.status_code, resp.json()["role"]) == (200, "editor")
    for link in links:
        assert (await client.post("/api/invitations/preview", json=link)).status_code == 200


async def _hand_over(client: httpx.AsyncClient, world: dict, user_id: str) -> None:
    resp = await client.post(f"/api/worlds/{world['id']}/transfer", json={"user_id": user_id})
    assert resp.status_code == 200, resp.text


async def test_handing_the_world_over_withdraws_nothing(client, world, bob) -> None:
    bob_client, bob_user = bob
    links = await _bob_joins_and_more_are_invited(client, world, bob_client, "editor")
    await _hand_over(client, world, bob_user["id"])
    for link in links:
        assert (await client.post("/api/invitations/preview", json=link)).status_code == 200


@pytest.mark.parametrize("change", ["viewer", "removed", "leaves"])
async def test_a_lower_role_or_removal_withdraws_the_invitations_they_made(
    client, world, bob, grant_role, change
) -> None:
    """Ana owned the world once, and knows the links she made then."""
    bob_client, bob_user = bob
    ana = world["owner_id"]
    await grant_role(world["id"], bob_user["id"], "editor")
    other = (await client.post("/api/worlds", json={"name": "Other"})).json()
    elsewhere = await _invite(client, other, "friend@example.com")
    hers = await _invite(client, world, "friend@example.com")
    await _hand_over(client, world, bob_user["id"])
    his = await _invite(bob_client, world, "carol@example.com")

    member = f"/api/worlds/{world['id']}/members/{ana}"
    if change == "viewer":
        assert (await bob_client.patch(member, json={"role": change})).status_code == 200
        assert (await client.post("/api/invitations/preview", json=hers)).status_code == 404
    resp = await (client if change == "leaves" else bob_client).delete(member)
    assert resp.status_code == 204, resp.text

    assert (await client.post("/api/invitations/accept", json=hers)).status_code == 404
    assert (await client.get(f"/api/worlds/{world['id']}")).status_code == 404
    for link in (his, elsewhere):
        assert (await client.post("/api/invitations/preview", json=link)).status_code == 200
