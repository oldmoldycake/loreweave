"""The admin page: accounts, reset links, other admins and who can sign up."""

import asyncio
import uuid

import pytest
from sqlalchemy import text

from app.core.config import Settings, get_settings
from app.main import create_app
from tests.conftest import ANA_USER, BOB_USER, CSRF_HEADER, app_client

EVE = {"email": "eve@example.com", "password": "hunter2hunter2", "display_name": "Eve"}


@pytest.fixture
async def ana(client):
    """The first account on the server, so its admin."""
    resp = await client.post("/api/auth/register", json=ANA_USER)
    assert resp.json()["is_admin"] is True
    return client, resp.json()


async def _users(client) -> dict[str, dict]:
    resp = await client.get("/api/admin/users")
    assert resp.status_code == 200, resp.text
    return {u["display_name"]: u for u in resp.json()}


async def test_everything_is_for_admins_only(ana, bob, anon):
    bob_client, bob_user = bob
    user = f"/api/admin/users/{bob_user['id']}"
    for method, url, body in (
        ("GET", "/api/admin/users", None),
        ("PATCH", user, {"is_admin": True}),
        ("POST", f"{user}/reset-link", None),
        ("DELETE", user, None),
        ("PATCH", "/api/admin/settings", {"open_signup": False}),
    ):
        assert (await bob_client.request(method, url, json=body)).status_code == 403, url
        resp = await anon.request(method, url, json=body, headers=CSRF_HEADER)
        assert resp.status_code == 401, url
    assert (await bob_client.get("/api/auth/me")).json()["is_admin"] is False


async def test_list_accounts(ana, bob, database_engine):
    client, _ = ana
    bob_client, _ = bob
    for name in ("One", "Two"):
        await bob_client.post("/api/worlds", json={"name": name})
    async with database_engine.begin() as conn:
        await conn.execute(text("UPDATE users SET password_hash = NULL WHERE NOT is_admin"))
    users = await _users(client)
    assert list(users) == ["Ana", "Bob"]
    assert (users["Ana"]["is_admin"], users["Ana"]["owned_world_count"]) == (True, 0)
    assert (users["Bob"]["is_admin"], users["Bob"]["owned_world_count"]) == (False, 2)
    assert (users["Ana"]["has_password"], users["Bob"]["has_password"]) == (True, False)


# --- admins


async def test_make_and_remove_an_admin(ana, bob):
    client, ana_user = ana
    bob_client, bob_user = bob
    url = f"/api/admin/users/{bob_user['id']}"
    assert (await client.patch(url, json={"is_admin": True})).status_code == 204
    assert set(await _users(bob_client)) == {"Ana", "Bob"}
    # Either can now remove the other, but not the last one left.
    resp = await bob_client.patch(f"/api/admin/users/{ana_user['id']}", json={"is_admin": False})
    assert resp.status_code == 204
    assert (await client.get("/api/admin/users")).status_code == 403
    assert (await bob_client.patch(url, json={"is_admin": False})).status_code == 409


async def test_two_admins_removing_each_other_leaves_one(ana, bob, database_engine):
    client, ana_user = ana
    bob_client, bob_user = bob
    for _ in range(10):
        async with database_engine.begin() as conn:
            await conn.execute(text("UPDATE users SET is_admin = true"))
        await asyncio.gather(
            client.patch(f"/api/admin/users/{bob_user['id']}", json={"is_admin": False}),
            bob_client.patch(f"/api/admin/users/{ana_user['id']}", json={"is_admin": False}),
        )
        async with database_engine.connect() as conn:
            assert await conn.scalar(text("SELECT count(*) FROM users WHERE is_admin")) == 1


async def test_only_admin_cannot_delete_their_account(ana, bob):
    client, _ = ana
    _, bob_user = bob
    body = {"password": ANA_USER["password"]}
    assert (await client.post("/api/auth/delete-account", json=body)).status_code == 409
    await client.patch(f"/api/admin/users/{bob_user['id']}", json={"is_admin": True})
    assert (await client.post("/api/auth/delete-account", json=body)).status_code == 204


# --- reset links


async def test_reset_link(ana, bob):
    client, _ = ana
    bob_client, bob_user = bob
    url = f"/api/admin/users/{bob_user['id']}/reset-link"
    link = (await client.post(url)).json()["url"]
    assert link.startswith("http://localhost:5173/reset-password#")
    assert (await bob_client.get("/api/auth/me")).status_code == 200  # nothing changed yet
    body = {"token": link.split("#")[1], "new_password": "a brand new passphrase"}
    assert (await bob_client.post("/api/auth/password/reset", json=body)).status_code == 204
    login = {"email": BOB_USER["email"], "password": "a brand new passphrase"}
    assert (await bob_client.post("/api/auth/login", json=login)).status_code == 200


async def test_no_reset_link_when_password_auth_is_off(ana, bob):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(password_auth_enabled=False)
    async with app_client(headers=CSRF_HEADER, app=app) as client:
        client.cookies = ana[0].cookies
        resp = await client.post(f"/api/admin/users/{bob[1]['id']}/reset-link")
        assert resp.status_code == 403


# --- deleting


async def test_deleted_account_leaves_its_worlds_to_the_admin(ana, bob):
    client, ana_user = ana
    bob_client, bob_user = bob
    worlds = [
        (await bob_client.post("/api/worlds", json={"name": name})).json()
        for name in ("Alone", "Shared")
    ]
    # Ana is already in one of them.
    invitation = await bob_client.post(
        f"/api/worlds/{worlds[1]['id']}/invitations",
        json={"email": ANA_USER["email"], "role": "viewer"},
    )
    await client.post("/api/invitations/accept", json={"token": invitation.json()["token"]})

    assert (await client.delete(f"/api/admin/users/{bob_user['id']}")).status_code == 204
    assert (await bob_client.get("/api/auth/me")).status_code == 401
    assert set(await _users(client)) == {"Ana"}
    mine = {w["name"]: w for w in (await client.get("/api/worlds")).json()}
    assert set(mine) == {"Alone", "Shared"}
    for world in mine.values():
        assert (world["role"], world["owner_id"]) == ("owner", ana_user["id"])
        members = (await client.get(f"/api/worlds/{world['id']}/members")).json()
        assert [(m["display_name"], m["role"]) for m in members] == [("Ana", "owner")]


async def test_an_inherited_world_has_no_invitation_open_for_the_admin(ana, bob, anon):
    """Someone had invited Ana to it before it was Bob's."""
    client, _ = ana
    bob_client, bob_user = bob
    anon.headers.update(CSRF_HEADER)
    await anon.post("/api/auth/register", json=EVE)
    world = (await anon.post("/api/worlds", json={"name": "Eve's"})).json()
    base = f"/api/worlds/{world['id']}"
    for email in (BOB_USER["email"], ANA_USER["email"], "carol@example.com"):
        invitation = await anon.post(f"{base}/invitations", json={"email": email, "role": "viewer"})
        if email == BOB_USER["email"]:
            token = {"token": invitation.json()["token"]}
            await bob_client.post("/api/invitations/accept", json=token)
    resp = await anon.post(f"{base}/transfer", json={"user_id": bob_user["id"]})
    assert resp.status_code == 200, resp.text

    assert (await client.delete(f"/api/admin/users/{bob_user['id']}")).status_code == 204
    pending = (await client.get(f"{base}/invitations")).json()
    assert [invitation["email"] for invitation in pending] == ["carol@example.com"]


async def test_admin_deletes_neither_themselves_nor_nobody(ana):
    client, ana_user = ana
    assert (await client.delete(f"/api/admin/users/{ana_user['id']}")).status_code == 409
    assert (await client.delete(f"/api/admin/users/{uuid.uuid4()}")).status_code == 404


# --- signing up


async def _sign_up_mode(client) -> str:
    return (await client.get("/api/auth/config")).json()["sign_up"]


async def test_only_invited_people_can_sign_up(ana, anon):
    client, _ = ana
    anon.headers.update(CSRF_HEADER)
    assert await _sign_up_mode(anon) == "open"
    resp = await client.patch("/api/admin/settings", json={"open_signup": False})
    assert resp.status_code == 204
    assert await _sign_up_mode(anon) == "invited"

    world = (await client.post("/api/worlds", json={"name": "Aria"})).json()
    base = f"/api/worlds/{world['id']}/invitations"
    revoked, used = [
        (await client.post(base, json={"email": f"{n}@example.com", "role": "viewer"})).json()
        for n in ("revoked", "eve")
    ]
    await client.delete(f"{base}/{revoked['id']}")
    for token in (None, "made up", revoked["token"]):
        resp = await anon.post("/api/auth/register", json={**EVE, "invitation": token})
        assert resp.status_code == 403, token
    resp = await anon.post("/api/auth/register", json={**EVE, "invitation": used["token"]})
    assert resp.status_code == 201, resp.text
    # Signing up doesn't use the invitation up; joining the world does.
    joined = await anon.post("/api/invitations/accept", json={"token": used["token"]})
    assert joined.status_code == 200
    again = {**EVE, "email": "eve2@example.com", "invitation": used["token"]}
    assert (await anon.post("/api/auth/register", json=again)).status_code == 403

    await client.patch("/api/admin/settings", json={"open_signup": True})
    assert await _sign_up_mode(anon) == "open"


async def test_an_empty_server_is_always_open(ana, anon):
    client, _ = ana
    await client.patch("/api/admin/settings", json={"open_signup": False})
    body = {"password": ANA_USER["password"]}
    assert (await client.post("/api/auth/delete-account", json=body)).status_code == 204
    assert await _sign_up_mode(anon) == "open"
    resp = await anon.post("/api/auth/register", json=EVE, headers=CSRF_HEADER)
    assert (resp.status_code, resp.json()["is_admin"]) == (201, True)


async def test_registration_enabled_false_shuts_out_invited_people_too(ana):
    client, _ = ana
    world = (await client.post("/api/worlds", json={"name": "Aria"})).json()
    invitation = await client.post(
        f"/api/worlds/{world['id']}/invitations", json={"email": EVE["email"], "role": "viewer"}
    )
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(registration_enabled=False)
    async with app_client(headers=CSRF_HEADER, app=app) as closed:
        assert await _sign_up_mode(closed) == "off"
        body = {**EVE, "invitation": invitation.json()["token"]}
        assert (await closed.post("/api/auth/register", json=body)).status_code == 403
