import asyncio
import threading
import time

import httpx
import pytest
from argon2 import extract_parameters
from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import security
from app.core.config import Settings, get_settings
from app.main import create_app
from app.models import User
from app.services import auth as auth_service
from tests.conftest import CSRF_HEADER, app_client, rows_held

ANA = {"email": "ana@example.com", "password": "correct horse battery", "display_name": "Ana"}
BEN = {"email": "ben@example.com", "password": "another fine passphrase", "display_name": "Ben"}


async def test_register_sets_session_cookie_and_returns_user(client: httpx.AsyncClient) -> None:
    resp = await client.post("/api/auth/register", json=ANA)
    assert resp.status_code == 201
    body = resp.json()
    assert body["email"] == "ana@example.com"
    assert body["display_name"] == "Ana"
    assert "password" not in body
    assert "password_hash" not in body
    assert resp.cookies.get("loreweave_session")


async def test_first_user_is_admin_second_is_not(client: httpx.AsyncClient) -> None:
    first = await client.post("/api/auth/register", json=ANA)
    assert first.json()["is_admin"] is True
    await client.post("/api/auth/logout")
    second = await client.post("/api/auth/register", json=BEN)
    assert second.json()["is_admin"] is False


async def test_me_roundtrip_and_logout(client: httpx.AsyncClient) -> None:
    await client.post("/api/auth/register", json=ANA)

    me = await client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["display_name"] == "Ana"

    out = await client.post("/api/auth/logout")
    assert out.status_code == 204

    assert (await client.get("/api/auth/me")).status_code == 401


async def test_login_roundtrip(client: httpx.AsyncClient) -> None:
    await client.post("/api/auth/register", json=ANA)
    await client.post("/api/auth/logout")

    resp = await client.post(
        "/api/auth/login", json={"email": ANA["email"], "password": ANA["password"]}
    )
    assert resp.status_code == 200
    assert (await client.get("/api/auth/me")).status_code == 200


async def test_login_wrong_password_rejected(client: httpx.AsyncClient) -> None:
    await client.post("/api/auth/register", json=ANA)
    await client.post("/api/auth/logout")

    resp = await client.post(
        "/api/auth/login", json={"email": ANA["email"], "password": "wrong password"}
    )
    assert resp.status_code == 401
    assert (await client.get("/api/auth/me")).status_code == 401


async def test_login_unknown_email_rejected(client: httpx.AsyncClient) -> None:
    resp = await client.post(
        "/api/auth/login", json={"email": "ghost@example.com", "password": "whatever"}
    )
    assert resp.status_code == 401


async def test_email_is_case_insensitive(client: httpx.AsyncClient) -> None:
    await client.post("/api/auth/register", json={**ANA, "email": "Ana@Example.com"})
    await client.post("/api/auth/logout")

    resp = await client.post(
        "/api/auth/login", json={"email": "ana@example.com", "password": ANA["password"]}
    )
    assert resp.status_code == 200


async def test_duplicate_email_conflict(client: httpx.AsyncClient) -> None:
    await client.post("/api/auth/register", json=ANA)
    await client.post("/api/auth/logout")

    resp = await client.post("/api/auth/register", json=ANA)
    assert resp.status_code == 409


async def test_registration_disabled_returns_403(database_engine) -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(registration_enabled=False)

    async with app_client(headers=CSRF_HEADER, app=app) as client:
        resp = await client.post("/api/auth/register", json=ANA)
    assert resp.status_code == 403


async def test_mutating_request_without_csrf_header_forbidden(database_engine) -> None:
    async with app_client() as bare_client:
        resp = await bare_client.post("/api/auth/register", json=ANA)
    assert resp.status_code == 403


async def test_password_auth_can_be_disabled(database_engine) -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(password_auth_enabled=False)
    async with app_client(headers=CSRF_HEADER, app=app) as c:
        resp = await c.post(
            "/api/auth/register",
            json={"email": "x@example.com", "password": "long enough pass", "display_name": "X"},
        )
        assert resp.status_code == 403
        resp = await c.post(
            "/api/auth/login",
            json={"email": "x@example.com", "password": "long enough pass"},
        )
        assert resp.status_code == 403


# --- checking passwords takes a while

ANA_LOGIN = {"email": ANA["email"], "password": ANA["password"]}


async def test_the_site_answers_during_a_login(client: httpx.AsyncClient, before_hashing) -> None:
    await client.post("/api/auth/register", json=ANA)
    before_hashing(lambda: time.sleep(0.5))

    login = asyncio.create_task(client.post("/api/auth/login", json=ANA_LOGIN))
    waits = []
    while not login.done():
        started = time.perf_counter()
        assert (await client.get("/api/healthz")).status_code == 200
        waits.append(time.perf_counter() - started)
        await asyncio.sleep(0.01)

    assert login.result().status_code == 200
    assert len(waits) > 10  # one or two, if a request had to wait for the login


async def test_reads_answer_while_more_logins_than_connections_wait(
    database_engine, before_hashing
) -> None:
    app = create_app()
    go = threading.Event()
    async with app_client(headers=CSRF_HEADER, app=app) as client:
        await client.post("/api/auth/register", json=ANA)
        before_hashing(lambda: go.wait(10))
        pool = app.state.engine.pool
        logins = [
            asyncio.create_task(client.post("/api/auth/login", json=ANA_LOGIN))
            for _ in range(pool.size() + pool._max_overflow + 3)
        ]
        try:
            async with asyncio.timeout(5):
                while security._hashing.statistics().tasks_waiting < len(logins) - 2:
                    assert not any(login.done() for login in logins)
                    await asyncio.sleep(0.01)
            assert security._hashing.borrowed_tokens == 2
            assert pool.checkedout() == 0
            async with asyncio.timeout(1):
                assert (await client.get("/api/auth/me")).status_code == 200
        finally:
            go.set()
            answers = await asyncio.gather(*logins)
    assert {answer.status_code for answer in answers} == {200}


@pytest.mark.parametrize(
    ("path", "body", "answer", "hashes"),
    [
        ("register", BEN, 201, 1),
        ("login", ANA_LOGIN, 200, 1),
        ("login", {**ANA_LOGIN, "password": "wrong"}, 401, 1),
        ("login", {**ANA_LOGIN, "email": "ghost@example.com"}, 401, 1),
        (
            "password",
            {"current_password": ANA["password"], "new_password": "a new passphrase"},
            204,
            2,
        ),
        ("password/reset", {"new_password": "a new passphrase"}, 204, 1),
        ("email", {"email": "new@example.com", "password": ANA["password"]}, 200, 1),
        ("delete-account", {"password": ANA["password"]}, 204, 1),
    ],
)
async def test_no_connection_is_held_while_a_password_is_hashed(
    database_engine, before_hashing, path, body, answer, hashes
) -> None:
    app = create_app()
    async with app_client(headers=CSRF_HEADER, app=app) as client:
        await client.post("/api/auth/register", json=ANA)
        if path == "password/reset":
            async with AsyncSession(database_engine) as db:
                user = await db.scalar(select(User))
                body = {**body, "token": await auth_service.create_password_reset(db, user)}
        held: list[int] = []
        before_hashing(lambda: held.append(app.state.engine.pool.checkedout()))

        resp = await client.post(f"/api/auth/{path}", json=body)

    assert resp.status_code == answer, resp.text
    assert held == [0] * hashes


@pytest.mark.parametrize("account", ["wrong password", "no account", "no password"])
async def test_every_refused_login_costs_the_same(
    client: httpx.AsyncClient, database_engine, monkeypatch, account
) -> None:
    await client.post("/api/auth/register", json=ANA)
    async with database_engine.begin() as conn:
        if account == "no account":
            await conn.execute(text("DELETE FROM users"))
        elif account == "no password":
            await conn.execute(text("UPDATE users SET password_hash = NULL"))
    real = security._hasher
    checked = []

    class Hasher:
        def verify(self, password_hash: str, password: str) -> bool:
            # How much work it is, and whether it took its turn.
            checked.append((extract_parameters(password_hash), security._hashing.borrowed_tokens))
            return real.verify(password_hash, password)

    monkeypatch.setattr(security, "_hasher", Hasher())
    resp = await client.post("/api/auth/login", json={**ANA_LOGIN, "password": "wrong"})

    assert resp.status_code == 401
    assert checked == [(extract_parameters(real.hash("x")), 1)]


async def test_no_session_for_a_password_that_was_changed(client, database_engine) -> None:
    await client.post("/api/auth/register", json=ANA)
    async with (
        AsyncSession(database_engine, expire_on_commit=False) as logging_in,
        AsyncSession(database_engine) as elsewhere,
    ):
        user = await auth_service.authenticate(logging_in, **ANA_LOGIN)
        await elsewhere.execute(update(User).values(password_hash="changed"))
        await elsewhere.commit()

        with pytest.raises(auth_service.PasswordChangedError):
            await auth_service.create_session(
                logging_in, user, ttl_days=1, verified_hash=user.password_hash
            )
    async with database_engine.connect() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM sessions")) == 1  # from registering


@pytest.mark.parametrize(
    "change", ["UPDATE users SET password_hash = 'changed'", "DELETE FROM users"]
)
async def test_login_while_the_password_or_the_account_goes(
    client: httpx.AsyncClient, database_engine, change
) -> None:
    await client.post("/api/auth/register", json=ANA)
    client.cookies.clear()
    async with rows_held(database_engine, change) as until_waiting:
        login = asyncio.create_task(client.post("/api/auth/login", json=ANA_LOGIN))
        await until_waiting(1)
    resp = await login
    assert (resp.status_code, resp.json()) == (401, {"detail": "Invalid email or password"})
    assert not resp.cookies
