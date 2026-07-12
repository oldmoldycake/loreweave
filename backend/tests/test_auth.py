import httpx

from app.core.config import Settings, get_settings
from app.main import create_app
from tests.conftest import CSRF_HEADER, app_client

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
    app.dependency_overrides[get_settings] = lambda: Settings(
        password_auth_enabled=False
    )
    async with app_client(headers=CSRF_HEADER, app=app) as c:
        resp = await c.post(
            "/api/auth/register",
            json={"email": "x@example.com", "password": "long enough pass",
                  "display_name": "X"},
        )
        assert resp.status_code == 403
        resp = await c.post(
            "/api/auth/login",
            json={"email": "x@example.com", "password": "long enough pass"},
        )
        assert resp.status_code == 403
