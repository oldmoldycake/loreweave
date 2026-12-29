"""Handing a world to another member."""

import asyncio
import uuid

import pytest
from sqlalchemy import text

from tests.conftest import ANA_USER, CSRF_HEADER, app_client


async def _roles(client, world) -> dict[str, str]:
    members = (await client.get(f"/api/worlds/{world['id']}/members")).json()
    return {m["display_name"]: m["role"] for m in members}


@pytest.mark.parametrize("role", ["viewer", "editor"])
async def test_transfer_swaps_the_roles(client, world, bob, grant_role, role):
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], role)
    base = f"/api/worlds/{world['id']}"
    resp = await client.post(f"{base}/transfer", json={"user_id": bob_user["id"]})
    assert resp.status_code == 200, resp.text
    assert resp.json()["owner_id"] == bob_user["id"]
    assert resp.json()["role"] == "editor"
    # The owner comes first in the list, though the other joined earlier.
    roles = await _roles(client, world)
    assert list(roles.items()) == [("Bob", "owner"), ("Ana", "editor")]

    # What only an owner may do is now up to the new one.
    assert (await client.patch(base, json={"published": True})).status_code == 403
    assert (await client.delete(base)).status_code == 403
    assert (await client.patch(base, json={"name": "Still an editor"})).status_code == 200
    assert (await bob_client.patch(base, json={"published": True})).status_code == 200
    me = world["owner_id"]
    assert (await bob_client.delete(f"{base}/members/{me}")).status_code == 204
    assert (await bob_client.delete(f"{base}/members/{bob_user['id']}")).status_code == 409


async def test_account_can_be_deleted_after_handing_its_worlds_over(client, world, bob, grant_role):
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    await client.post(f"/api/worlds/{world['id']}/transfer", json={"user_id": bob_user["id"]})
    # Ana was here first, so she's also the only admin.
    await client.patch(f"/api/admin/users/{bob_user['id']}", json={"is_admin": True})
    resp = await client.post("/api/auth/delete-account", json={"password": ANA_USER["password"]})
    assert resp.status_code == 204
    assert await _roles(bob_client, world) == {"Bob": "owner"}


async def test_only_to_a_member(client, world, bob):
    for user_id in (bob[1]["id"], str(uuid.uuid4())):
        resp = await client.post(f"/api/worlds/{world['id']}/transfer", json={"user_id": user_id})
        assert resp.status_code == 404
    assert await _roles(client, world) == {"Ana": "owner"}


async def test_only_by_the_owner(client, world, bob, grant_role):
    bob_client, bob_user = bob
    url, body = f"/api/worlds/{world['id']}/transfer", {"user_id": bob_user["id"]}
    assert (await bob_client.post(url, json=body)).status_code == 404
    await grant_role(world["id"], bob_user["id"], "editor")
    assert (await bob_client.post(url, json=body)).status_code == 403
    assert await _roles(client, world) == {"Ana": "owner", "Bob": "editor"}


async def test_transfer_to_yourself_changes_nothing(client, world):
    url = f"/api/worlds/{world['id']}/transfer"
    resp = await client.post(url, json={"user_id": world["owner_id"]})
    assert (resp.status_code, resp.json()["role"]) == (200, "owner")
    assert await _roles(client, world) == {"Ana": "owner"}


async def test_always_exactly_one_owner_who_is_a_member(
    client, world, bob, grant_role, database_engine
):
    """Two hand-overs at once, while both of the people chosen leave."""
    bob_client, bob_user = bob
    async with app_client(headers=CSRF_HEADER) as carol_client:
        carol = {"email": "carol@example.com", "password": "hunter2hunter2", "display_name": "C"}
        carol_user = (await carol_client.post("/api/auth/register", json=carol)).json()
        people = {bob_user["id"]: bob_client, carol_user["id"]: carol_client}
        for _ in range(12):
            made = (await client.post("/api/worlds", json={"name": "Contested"})).json()
            base = f"/api/worlds/{made['id']}"
            for user_id in people:
                await grant_role(made["id"], user_id, "editor")
            answers = await asyncio.gather(
                *(client.post(f"{base}/transfer", json={"user_id": u}) for u in people),
                *(c.delete(f"{base}/members/{u}") for u, c in people.items()),
            )
            assert {a.status_code for a in answers} <= {200, 204, 403, 404, 409}
            async with database_engine.connect() as conn:
                owner = await conn.scalar(
                    text("SELECT owner_id FROM worlds WHERE id = :w"), {"w": made["id"]}
                )
                owners = await conn.scalars(
                    text(
                        "SELECT user_id FROM world_members WHERE world_id = :w AND role = 'owner'"
                    ),
                    {"w": made["id"]},
                )
                assert owners.all() == [owner]
