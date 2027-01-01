"""Changing a name, email address or password, resetting a password, and
deleting an account."""

import asyncio
import re
import threading

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import security
from app.core.config import Settings, get_settings
from app.main import create_app
from app.services import auth as auth_service
from app.services.auth import delete_expired_sessions
from app.services.email import (
    get_address_changed_email_sender,
    get_confirm_address_email_sender,
    get_reset_email_sender,
)
from scripts.reset_password import reset_link
from tests.conftest import ANA_USER, BOB_USER, CSRF_HEADER, app_client, rows_held
from tests.test_maps import _png

NEW_PASSWORD = "a brand new passphrase"
NEW_EMAIL = "ana.new@example.com"
ANA_ROW = f"SELECT id FROM users WHERE email = '{ANA_USER['email']}' FOR UPDATE"


@pytest.fixture
async def make_client(database_engine):
    """Clients of an app with the given settings; `sent` holds its emails."""
    clients, sent = [], []

    async def _client(**settings) -> httpx.AsyncClient:
        app = create_app()
        app.dependency_overrides[get_settings] = lambda: Settings(**settings)

        async def _record(_, *, to, reset_url):
            sent.append((to, reset_url))

        async def _record_confirm(_, *, to, confirm_url):
            sent.append((to, confirm_url))

        async def _record_changed(_, *, to):
            sent.append((to, "changed"))

        app.dependency_overrides[get_reset_email_sender] = lambda: _record
        app.dependency_overrides[get_confirm_address_email_sender] = lambda: _record_confirm
        app.dependency_overrides[get_address_changed_email_sender] = lambda: _record_changed
        manager = app_client(headers=CSRF_HEADER, app=app)
        clients.append(manager)
        return await manager.__aenter__()

    _client.sent = sent
    yield _client
    for manager in reversed(clients):
        await manager.__aexit__(None, None, None)


@pytest.fixture
async def mail(make_client):
    """(client with ANA_USER signed up, emails) with SMTP set up."""
    client = await make_client(smtp_host="mail.example.com")
    assert (await client.post("/api/auth/register", json=ANA_USER)).status_code == 201
    return client, make_client.sent


async def _login(client, password, email=ANA_USER["email"]) -> int:
    resp = await client.post("/api/auth/login", json={"email": email, "password": password})
    return resp.status_code


async def _signed_in(client) -> bool:
    return (await client.get("/api/auth/me")).status_code == 200


async def _make_sso_only(database_engine, email=ANA_USER["email"]):
    async with database_engine.begin() as conn:
        await conn.execute(
            text("UPDATE users SET password_hash = NULL WHERE email = :e"), {"e": email}
        )


def _token(url: str) -> str:
    return url.split("#")[1]


async def _change_email(client, email=NEW_EMAIL, password=ANA_USER["password"]) -> httpx.Response:
    return await client.post("/api/auth/email", json={"email": email, "password": password})


async def _confirm(client, url) -> int:
    resp = await client.post("/api/auth/email/confirm", json={"token": _token(url)})
    return resp.status_code


async def _email(client) -> str:
    return (await client.get("/api/auth/me")).json()["email"]


# --- the name


async def test_change_the_name(client, world):
    resp = await client.patch("/api/auth/me", json={"display_name": "  Ana Karenina "})
    assert resp.status_code == 200
    assert resp.json()["display_name"] == "Ana Karenina"
    [member] = (await client.get(f"/api/worlds/{world['id']}/members")).json()
    assert member["display_name"] == "Ana Karenina"


async def test_a_name_can_not_be_blank_or_too_long(client, world):
    for name in ("", "   ", "x" * 121):
        resp = await client.patch("/api/auth/me", json={"display_name": name})
        assert resp.status_code == 422
    client.cookies.clear()
    assert (await client.patch("/api/auth/me", json={"display_name": "Eve"})).status_code == 401
    resp = await client.post("/api/auth/register", json={**BOB_USER, "display_name": "  "})
    assert resp.status_code == 422


# --- the email address, on a server that can't send emails


async def test_change_the_email_at_once(client, world):
    assert (await client.get("/api/auth/config")).json()["email_change"] == "at_once"
    resp = await _change_email(client, " Ana.New@Example.com")
    assert (resp.status_code, resp.json()) == (200, {"email_sent": False})
    assert await _email(client) == NEW_EMAIL
    assert await _login(client, ANA_USER["password"]) == 401
    assert await _login(client, ANA_USER["password"], NEW_EMAIL) == 200


async def test_change_the_email_refusals(client, world, bob, database_engine):
    for resp, expected in (
        (await _change_email(client, password="not it"), 403),
        (await _change_email(client, "not an address"), 422),
        (await _change_email(client, "BOB@example.com"), 409),
        (await _change_email(client, ANA_USER["email"]), 409),
    ):
        assert resp.status_code == expected
    await _make_sso_only(database_engine)
    assert (await _change_email(client, password="")).status_code == 409
    assert await _email(client) == ANA_USER["email"]
    client.cookies.clear()
    assert (await _change_email(client)).status_code == 401


async def test_changing_the_email_voids_reset_links(client, world):
    # The link may have gone to whoever has the old address.
    url = await reset_link(ANA_USER["email"])
    assert (await _change_email(client)).status_code == 200
    body = {"token": _token(url), "new_password": NEW_PASSWORD}
    assert (await client.post("/api/auth/password/reset", json=body)).status_code == 400


async def test_who_can_change_their_email(make_client):
    """An unproven address can be claimed only where signing up allows it too:
    with SSO, it decides which account a first sign-in leads to."""
    sso = {
        "oidc_enabled": True,
        "oidc_issuer": "https://sso.example.com",
        "oidc_client_id": "x",
        "oidc_client_secret": "x",
        "session_secret": "x" * 32,
    }
    closed = {"registration_enabled": False}
    here = await make_client()
    await here.post("/api/auth/register", json=ANA_USER)
    for settings, mode in (
        (closed, "at_once"),
        (sso, "at_once"),
        (sso | closed, "off"),
        (sso | closed | {"smtp_host": "mail.example.com"}, "by_link"),
        ({"smtp_host": "mail.example.com", "password_auth_enabled": False} | sso, "off"),
    ):
        client = await make_client(**settings)
        client.cookies = here.cookies
        assert (await client.get("/api/auth/config")).json()["email_change"] == mode
        resp = await _change_email(client, ANA_USER["email"])
        assert resp.status_code == (403 if mode == "off" else 409)
        if mode == "off":
            assert await _confirm(client, "#x") == 403


@pytest.mark.parametrize("settings", [{}, {"smtp_host": "mail.example.com"}])
async def test_the_password_goes_while_the_email_changes(make_client, database_engine, settings):
    client = await make_client(**settings)
    await client.post("/api/auth/register", json=ANA_USER)
    change = "UPDATE users SET password_hash = 'changed'"
    async with rows_held(database_engine, change) as until_waiting:
        changing = asyncio.create_task(_change_email(client))
        await until_waiting(1)
    resp = await changing
    assert (resp.status_code, resp.json()) == (403, {"detail": "That isn't your password"})
    assert await _email(client) == ANA_USER["email"]
    assert make_client.sent == []
    async with database_engine.connect() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM email_changes")) == 0


# --- the email address, with a link


async def test_change_the_email_by_link(mail):
    client, sent = mail
    resp = await _change_email(client, "Ana.New@example.com")
    assert (resp.status_code, resp.json()) == (200, {"email_sent": True})
    [(to, url)] = sent
    assert to.lower() == NEW_EMAIL
    assert re.fullmatch(r"http://localhost:5173/confirm-email#[\w-]{43}", url)
    # Nothing has changed until it's opened.
    assert await _email(client) == ANA_USER["email"]
    assert await _login(client, ANA_USER["password"], NEW_EMAIL) == 401

    assert await _confirm(client, url) == 200
    assert await _email(client) == NEW_EMAIL
    assert await _login(client, ANA_USER["password"], NEW_EMAIL) == 200
    assert sent[1:] == [(ANA_USER["email"], "changed")]
    assert await _confirm(client, url) == 400  # it worked once


async def test_only_the_account_itself_can_confirm(mail, make_client):
    client, sent = mail
    stranger = await make_client(smtp_host="mail.example.com")
    await _change_email(client)
    url = sent[0][1]
    assert await _confirm(stranger, url) == 401
    await stranger.post("/api/auth/register", json=BOB_USER)
    assert await _confirm(stranger, url) == 400
    assert await _email(stranger) == BOB_USER["email"]
    assert await _confirm(client, url) == 200


async def test_asking_again_replaces_the_link(mail):
    client, sent = mail
    await _change_email(client, "typo@example.com")
    await _change_email(client)
    assert await _confirm(client, sent[0][1]) == 400
    assert await _confirm(client, sent[1][1]) == 200
    assert await _email(client) == NEW_EMAIL


async def test_the_address_was_taken_before_confirming(mail, make_client):
    client, sent = mail
    await _change_email(client)
    other = await make_client()
    await other.post("/api/auth/register", json={**BOB_USER, "email": NEW_EMAIL})
    assert await _confirm(client, sent[0][1]) == 409
    assert await _email(client) == ANA_USER["email"]
    assert len(sent) == 1


async def test_confirmation_link_expires(mail, database_engine):
    client, sent = mail
    await _change_email(client)
    async with database_engine.begin() as conn:
        row = await conn.execute(
            text("SELECT token_hash, expires_at - now() AS left FROM email_changes")
        )
        token_hash, left = row.one()
        assert len(token_hash) == 64 and token_hash != _token(sent[0][1])
        assert 23.9 < left.total_seconds() / 3600 <= 24
        await conn.execute(text("UPDATE email_changes SET expires_at = now()"))
    assert await _confirm(client, sent[0][1]) == 400
    assert await _email(client) == ANA_USER["email"]
    async with AsyncSession(database_engine) as db:
        await delete_expired_sessions(db)
    async with database_engine.connect() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM email_changes")) == 0


# --- changing the password


async def test_change_password_signs_out_other_devices(make_client):
    here, elsewhere = await make_client(), await make_client()
    await here.post("/api/auth/register", json=ANA_USER)
    assert await _login(elsewhere, ANA_USER["password"]) == 200
    resp = await here.post(
        "/api/auth/password",
        json={"current_password": ANA_USER["password"], "new_password": NEW_PASSWORD},
    )
    assert resp.status_code == 204
    assert await _signed_in(here)
    assert not await _signed_in(elsewhere)
    assert await _login(elsewhere, ANA_USER["password"]) == 401
    assert await _login(elsewhere, NEW_PASSWORD) == 200


async def test_change_password_leaves_other_people_signed_in(client, world, bob):
    bob_client, _ = bob
    await client.post(
        "/api/auth/password",
        json={"current_password": ANA_USER["password"], "new_password": NEW_PASSWORD},
    )
    assert await _signed_in(bob_client)


async def test_change_password_needs_the_current_one(client, world):
    for body, expected in (
        ({"current_password": "not it", "new_password": NEW_PASSWORD}, 403),
        ({"current_password": ANA_USER["password"], "new_password": "short"}, 422),
    ):
        assert (await client.post("/api/auth/password", json=body)).status_code == expected
    assert await _login(client, ANA_USER["password"]) == 200


async def test_two_password_changes_at_once(make_client, database_engine):
    first, second = await make_client(), await make_client()
    await first.post("/api/auth/register", json=ANA_USER)
    assert await _login(second, ANA_USER["password"]) == 200
    changes = []
    async with rows_held(database_engine, ANA_ROW) as until_waiting:
        for client, password in ((first, NEW_PASSWORD), (second, "yet another passphrase")):
            body = {"current_password": ANA_USER["password"], "new_password": password}
            changes.append(asyncio.create_task(client.post("/api/auth/password", json=body)))
            await until_waiting(len(changes))
    done, refused = await asyncio.gather(*changes)
    assert (done.status_code, refused.status_code) == (204, 403)
    assert refused.json() == {"detail": "That isn't your current password"}
    assert await _signed_in(first)
    assert not await _signed_in(second)
    assert await _login(second, NEW_PASSWORD) == 200


async def test_change_password_needs_a_session(client):
    body = {"current_password": "x", "new_password": NEW_PASSWORD}
    assert (await client.post("/api/auth/password", json=body)).status_code == 401


async def test_sso_only_account_has_no_password_to_change(client, world, database_engine):
    assert (await client.get("/api/auth/me")).json()["has_password"] is True
    await _make_sso_only(database_engine)
    assert (await client.get("/api/auth/me")).json()["has_password"] is False
    resp = await client.post(
        "/api/auth/password", json={"current_password": "", "new_password": NEW_PASSWORD}
    )
    assert resp.status_code == 409


# --- resetting


async def test_reset_by_email(mail):
    client, sent = mail
    resp = await client.post("/api/auth/password/forgot", json={"email": "ANA@example.com"})
    assert resp.status_code == 204
    [(to, url)] = sent
    assert to == ANA_USER["email"]
    # After the '#', so no server or proxy ever logs it.
    assert re.fullmatch(r"http://localhost:5173/reset-password#[\w-]{43}", url)

    body = {"token": _token(url), "new_password": NEW_PASSWORD}
    assert (await client.post("/api/auth/password/reset", json=body)).status_code == 204
    assert not await _signed_in(client)  # every session is gone
    assert await _login(client, ANA_USER["password"]) == 401
    assert await _login(client, NEW_PASSWORD) == 200
    # The link worked once.
    assert (await client.post("/api/auth/password/reset", json=body)).status_code == 400


async def test_forgot_password_does_not_tell_who_has_an_account(mail, database_engine):
    client, sent = mail
    known = await client.post("/api/auth/password/forgot", json={"email": ANA_USER["email"]})
    unknown = await client.post("/api/auth/password/forgot", json={"email": "no@example.com"})
    assert (known.status_code, known.content) == (unknown.status_code, unknown.content)
    assert len(sent) == 1


async def test_reset_mails_are_spaced_out(mail, database_engine):
    client, sent = mail
    for _ in range(3):
        await client.post("/api/auth/password/forgot", json={"email": ANA_USER["email"]})
    assert len(sent) == 1
    async with database_engine.begin() as conn:
        await conn.execute(
            text("UPDATE password_resets SET created_at = now() - interval '3 minutes'")
        )
    await client.post("/api/auth/password/forgot", json={"email": ANA_USER["email"]})
    assert len(sent) == 2


async def test_sso_only_account_gets_no_reset_mail(mail, database_engine):
    client, sent = mail
    await _make_sso_only(database_engine)
    resp = await client.post("/api/auth/password/forgot", json={"email": ANA_USER["email"]})
    assert resp.status_code == 204
    assert sent == []


async def test_reset_link_expires(mail, database_engine):
    client, sent = mail
    await client.post("/api/auth/password/forgot", json={"email": ANA_USER["email"]})
    async with database_engine.begin() as conn:
        minutes = await conn.scalar(
            text("SELECT extract(epoch FROM expires_at - now()) / 60 FROM password_resets")
        )
        assert 58 < minutes <= 60
        await conn.execute(text("UPDATE password_resets SET expires_at = now()"))
    body = {"token": _token(sent[0][1]), "new_password": NEW_PASSWORD}
    assert (await client.post("/api/auth/password/reset", json=body)).status_code == 400
    assert await _login(client, ANA_USER["password"]) == 200


async def test_changing_the_password_voids_reset_links(mail):
    client, sent = mail
    await client.post("/api/auth/password/forgot", json={"email": ANA_USER["email"]})
    await client.post(
        "/api/auth/password",
        json={"current_password": ANA_USER["password"], "new_password": NEW_PASSWORD},
    )
    body = {"token": _token(sent[0][1]), "new_password": "someone else's choice"}
    assert (await client.post("/api/auth/password/reset", json=body)).status_code == 400


async def test_only_the_hash_of_the_token_is_stored(mail, database_engine):
    client, sent = mail
    await client.post("/api/auth/password/forgot", json={"email": ANA_USER["email"]})
    async with database_engine.connect() as conn:
        stored = await conn.scalar(text("SELECT token_hash FROM password_resets"))
    assert len(stored) == 64 and stored != _token(sent[0][1])


async def test_without_smtp_no_reset_by_email(client):
    config = (await client.get("/api/auth/config")).json()
    assert config["password_reset_email"] is False
    resp = await client.post("/api/auth/password/forgot", json={"email": "a@example.com"})
    assert resp.status_code == 403


async def test_no_passwords_when_password_auth_is_off(make_client):
    client = await make_client(smtp_host="mail.example.com")
    await client.post("/api/auth/register", json=ANA_USER)
    off = await make_client(smtp_host="mail.example.com", password_auth_enabled=False)
    off.cookies = client.cookies
    assert (await off.get("/api/auth/config")).json()["password_reset_email"] is False
    for path, body in (
        ("", {"current_password": ANA_USER["password"], "new_password": NEW_PASSWORD}),
        ("/forgot", {"email": ANA_USER["email"]}),
        ("/reset", {"token": "x", "new_password": NEW_PASSWORD}),
    ):
        assert (await off.post(f"/api/auth/password{path}", json=body)).status_code == 403


async def test_reset_command(client, world, database_engine):
    assert await reset_link("nobody@example.com") is None
    url = await reset_link(" Ana@Example.com")
    body = {"token": _token(url), "new_password": NEW_PASSWORD}
    assert (await client.post("/api/auth/password/reset", json=body)).status_code == 204
    assert await _login(client, NEW_PASSWORD) == 200


# --- deleting


async def test_delete_account(client, database_engine):
    await client.post("/api/auth/register", json=ANA_USER)
    session = dict(client.cookies)
    resp = await client.post("/api/auth/delete-account", json={"password": ANA_USER["password"]})
    assert resp.status_code == 204
    assert not client.cookies
    client.cookies.update(session)
    assert not await _signed_in(client)
    async with database_engine.connect() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM users")) == 0
    # The address is free again.
    client.cookies.clear()
    assert (await client.post("/api/auth/register", json=ANA_USER)).status_code == 201


async def test_delete_account_needs_the_password(client):
    await client.post("/api/auth/register", json=ANA_USER)
    for body in ({}, {"password": "not it"}):
        assert (await client.post("/api/auth/delete-account", json=body)).status_code == 403
    assert await _signed_in(client)


async def test_delete_account_without_a_password(client, database_engine):
    await client.post("/api/auth/register", json=ANA_USER)
    await _make_sso_only(database_engine)
    assert (await client.post("/api/auth/delete-account", json={})).status_code == 204


async def test_a_password_is_set_while_an_account_without_one_is_deleted(client, database_engine):
    await client.post("/api/auth/register", json=ANA_USER)
    await _make_sso_only(database_engine)
    change = "UPDATE users SET password_hash = 'set'"
    async with rows_held(database_engine, change) as until_waiting:
        deleting = asyncio.create_task(client.post("/api/auth/delete-account", json={}))
        await until_waiting(1)
    assert (await deleting).status_code == 403
    assert await _signed_in(client)


@pytest.mark.parametrize("has_password", [True, False])
async def test_the_session_ends_while_the_account_is_deleted(
    make_client, database_engine, has_password
):
    """Nothing but the session says whose account it is: there's no password, or
    the server doesn't take any."""
    client = await make_client()
    await client.post("/api/auth/register", json=ANA_USER)
    session = dict(client.cookies)
    if has_password:
        client = await make_client(password_auth_enabled=False)
        client.cookies.update(session)
    else:
        await _make_sso_only(database_engine)
    change = "WITH ended AS (DELETE FROM sessions) SELECT id FROM users FOR UPDATE"
    async with rows_held(database_engine, change) as until_waiting:
        deleting = asyncio.create_task(client.post("/api/auth/delete-account", json={}))
        await until_waiting(1)
    assert (await deleting).status_code == 401
    async with database_engine.connect() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM users")) == 1


async def test_two_admins_deleting_themselves_at_once_leaves_one(client, bob, database_engine):
    bob_client, _ = bob
    # The last one on a server may go even as its only admin.
    await client.post("/api/auth/register", json={**ANA_USER, "email": "cleo@example.com"})
    await client.post("/api/auth/register", json=ANA_USER)
    async with database_engine.begin() as conn:
        await conn.execute(text("UPDATE users SET is_admin = (email != 'cleo@example.com')"))
    async with rows_held(database_engine, "SELECT id FROM users FOR UPDATE") as until_waiting:
        deletions = [
            asyncio.create_task(
                each.post("/api/auth/delete-account", json={"password": user["password"]})
            )
            for each, user in ((client, ANA_USER), (bob_client, BOB_USER))
        ]
        await until_waiting(2)
    answers = await asyncio.gather(*deletions)
    assert sorted(answer.status_code for answer in answers) == [204, 409]


async def test_two_admins_delete_themselves_while_someone_becomes_one(
    client, bob, database_engine, monkeypatch
):
    bob_client, _ = bob
    await client.post("/api/auth/register", json=ANA_USER)
    # Before both of them in the order of ids, in which rows are locked.
    cleo = "00000000-0000-0000-0000-000000000000"
    async with database_engine.begin() as conn:
        await conn.execute(text("UPDATE users SET is_admin = true"))
        await conn.execute(
            text(
                "INSERT INTO users (id, email, display_name, is_admin)"
                " VALUES (:id, 'cleo@example.com', 'Cleo', false)"
            ),
            {"id": cleo},
        )
    lock_verified = auth_service.lock_verified
    reached, resume = asyncio.Event(), asyncio.Event()

    async def pause_the_first(*args, **kwargs) -> None:
        if not reached.is_set():
            reached.set()
            await resume.wait()
        await lock_verified(*args, **kwargs)

    monkeypatch.setattr(auth_service, "lock_verified", pause_the_first)

    def delete(each, user) -> asyncio.Task:
        body = {"password": user["password"]}
        return asyncio.create_task(each.post("/api/auth/delete-account", json=body))

    try:
        first = delete(client, ANA_USER)
        async with asyncio.timeout(5):
            await reached.wait()  # with the admins there are locked
        resp = await client.patch(f"/api/admin/users/{cleo}", json={"is_admin": True})
        assert resp.status_code == 204
        async with rows_held(database_engine, "SELECT 1") as until_waiting:  # holds nothing
            second = delete(bob_client, BOB_USER)
            await until_waiting(1)
    finally:
        resume.set()
    assert [(await each).status_code for each in (first, second)] == [204, 204]


async def test_becoming_the_only_admin_while_deleting_the_account(
    client, bob, database_engine, before_hashing
):
    bob_client, _ = bob  # the first account, so an admin
    await client.post("/api/auth/register", json=ANA_USER)
    go = threading.Event()
    before_hashing(lambda: go.wait(10))
    deleting = asyncio.create_task(
        client.post("/api/auth/delete-account", json={"password": ANA_USER["password"]})
    )
    try:
        async with asyncio.timeout(5):
            while not security._hashing.borrowed_tokens:
                assert not deleting.done(), deleting.result().text
                await asyncio.sleep(0.01)
        async with database_engine.begin() as conn:
            await conn.execute(text("UPDATE users SET is_admin = NOT is_admin"))
    finally:
        go.set()
    assert (await deleting).status_code == 409
    assert await _signed_in(client)


async def test_delete_account_refused_while_owning_a_world(client, world):
    body = {"password": ANA_USER["password"]}
    resp = await client.post("/api/auth/delete-account", json=body)
    assert resp.status_code == 409
    assert (await client.get(f"/api/worlds/{world['id']}")).status_code == 200
    await client.delete(f"/api/worlds/{world['id']}")
    assert (await client.post("/api/auth/delete-account", json=body)).status_code == 204


async def test_what_they_added_to_other_worlds_stays(
    client, world, bob, grant_role, database_engine
):
    bob_client, bob_user = bob
    base = f"/api/worlds/{world['id']}"
    invitation = await client.post(
        f"{base}/invitations", json={"email": BOB_USER["email"], "role": "editor"}
    )
    token = {"token": invitation.json()["token"]}
    assert (await bob_client.post("/api/invitations/accept", json=token)).status_code == 200
    types = (await bob_client.get(f"{base}/entities/types")).json()
    entity = await bob_client.post(
        f"{base}/entities", json={"entity_type_id": types[0]["id"], "name": "Frodo"}
    )
    files = {"file": ("a.png", _png(), "image/png")}
    media = await bob_client.post(f"{base}/entities/{entity.json()['id']}/media", files=files)
    world_map = await bob_client.post(f"{base}/maps", files=files, data={"name": "Coast"})
    assert (media.status_code, world_map.status_code) == (201, 201)

    resp = await bob_client.post(
        "/api/auth/delete-account", json={"password": BOB_USER["password"]}
    )
    assert resp.status_code == 204
    assert (await client.get(f"{base}/media/{media.json()['id']}/file")).status_code == 200
    assert (await client.get(f"{base}/maps/{world_map.json()['id']}")).status_code == 200
    members = (await client.get(f"{base}/members")).json()
    assert [m["email"] for m in members] == [ANA_USER["email"]]


async def _bob_joins_as(client, bob_client, world: dict, email: str) -> dict:
    """Bob uses an invitation to this address. Returns what accepting the next
    one to it takes."""
    tokens = []
    for _ in range(2):
        resp = await client.post(
            f"/api/worlds/{world['id']}/invitations", json={"email": email, "role": "editor"}
        )
        tokens.append({"token": resp.json()["token"]})
        if len(tokens) == 1:
            resp = await bob_client.post("/api/invitations/accept", json=tokens[0])
            assert resp.status_code == 200, resp.text
    return tokens[1]


def _delete_bob(client, bob, by: str):
    bob_client, bob_user = bob
    if by == "an admin":
        return client.delete(f"/api/admin/users/{bob_user['id']}")
    body = {"password": BOB_USER["password"]}
    return bob_client.post("/api/auth/delete-account", json=body)


@pytest.mark.parametrize("by", ["themselves", "an admin"])
async def test_deleting_an_account_withdraws_its_invitations(client, world, bob, by):
    bob_client, _ = bob
    other = (await client.post("/api/worlds", json={"name": "Other"})).json()
    links = [
        await _bob_joins_as(client, bob_client, each, "bob.work@example.com")
        for each in (world, other)
    ]
    # Somebody else's, and one to a world he wasn't in.
    elsewhere = (await client.post("/api/worlds", json={"name": "Elsewhere"})).json()
    kept = []
    for each, email in ((world, "carol@example.com"), (elsewhere, "bob.work@example.com")):
        resp = await client.post(
            f"/api/worlds/{each['id']}/invitations", json={"email": email, "role": "viewer"}
        )
        kept.append({"token": resp.json()["token"]})

    assert (await _delete_bob(client, bob, by)).status_code == 204
    bob_client.cookies.clear()
    assert (await bob_client.post("/api/auth/register", json=BOB_USER)).status_code == 201
    for link in links:
        assert (await bob_client.post("/api/invitations/accept", json=link)).status_code == 404
    for link in kept:
        assert (await bob_client.post("/api/invitations/preview", json=link)).status_code == 200


@pytest.mark.parametrize("by", ["themselves", "an admin"])
@pytest.mark.parametrize("first", ["other", "delete"])
@pytest.mark.parametrize("other", ["accept", "role", "transfer"])
async def test_deleting_an_account_while_its_worlds_change(
    client, world, bob, database_engine, other, first, by
):
    bob_client, bob_user = bob
    link = await _bob_joins_as(client, bob_client, world, "bob.work@example.com")
    base = f"/api/worlds/{world['id']}"
    member = f"{base}/members/{bob_user['id']}"
    send = {
        "accept": lambda: bob_client.post("/api/invitations/accept", json=link),
        "role": lambda: client.patch(member, json={"role": "viewer"}),
        "transfer": lambda: client.post(f"{base}/transfer", json={"user_id": bob_user["id"]}),
        "delete": lambda: _delete_bob(client, bob, by),
    }
    answers = {}
    hold = "SELECT id FROM worlds WHERE id = :w FOR UPDATE"
    async with rows_held(database_engine, hold, w=world["id"]) as until_waiting:
        order = [other, "delete"] if first == "other" else ["delete", other]
        for waiting, name in enumerate(order, start=1):
            answers[name] = asyncio.create_task(send[name]())
            await until_waiting(waiting)
    codes = {name: (await answer).status_code for name, answer in answers.items()}
    # A member already, whose role can be changed, or someone who has gone.
    expected = {"accept": 409, "role": 200, "transfer": 200}[other] if first == "other" else 404
    # An admin inherits what he was handed, but he can't leave it behind himself.
    refused = (other, first, by) == ("transfer", "other", "themselves")
    assert codes == {other: expected, "delete": 409 if refused else 204}


async def test_password_endpoints_are_rate_limited(database_engine, monkeypatch):
    monkeypatch.setenv("AUTH_RATE_LIMIT_RPM", "1")
    monkeypatch.setenv("AUTH_RATE_LIMIT_BURST", "2")
    get_settings.cache_clear()
    try:
        for path in ("password", "password/forgot", "password/reset", "email", "delete-account"):
            async with app_client(headers=CSRF_HEADER, app=create_app()) as client:
                codes = [
                    (await client.post(f"/api/auth/{path}", json={})).status_code for _ in range(3)
                ]
                assert codes[2] == 429 and 429 not in codes[:2], path
    finally:
        get_settings.cache_clear()
