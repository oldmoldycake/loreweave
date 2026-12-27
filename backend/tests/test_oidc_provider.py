"""The whole sign-in, with the real Authlib client against a small provider.

test_oidc.py swaps the client for a fake, which says nothing about Authlib
itself: these are the tests that notice when an update changes how it talks to
a provider or which errors it raises."""

import asyncio
import time
from collections.abc import AsyncIterator
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
import uvicorn
from fastapi import FastAPI, Request, Response
from joserfc import jwt
from joserfc.jwk import KeySet, RSAKey
from sqlalchemy import text

from app.core.config import Settings, get_settings
from app.main import create_app
from app.services import oidc as oidc_service
from tests.conftest import app_client

CLIENT_ID = "loreweave"
CALLBACK = "/api/auth/oidc/callback"


class Provider:
    """Issues whatever the test asks for, valid by default."""

    def __init__(self) -> None:
        self.key = RSAKey.generate_key(2048, parameters={"kid": "1"})
        self.signing_key = self.key
        self.issuer = ""  # filled in once the port is known
        self.claims: dict = {}
        self.broken: set[str] = set()
        self.nonce: str | None = None
        self.app = FastAPI()
        self.app.middleware("http")(self._break)
        self.app.get("/.well-known/openid-configuration")(self._metadata)
        self.app.get("/jwks")(self._jwks)
        self.app.post("/token")(self._token)

    async def _break(self, request: Request, call_next) -> Response:
        if request.url.path.rsplit("/", 1)[-1] in self.broken:
            return Response("Bad gateway", 502)
        return await call_next(request)

    async def _metadata(self) -> dict:
        base = self.issuer.rstrip("/")
        return {
            "issuer": self.issuer,
            "authorization_endpoint": f"{base}/authorize",
            "token_endpoint": f"{base}/token",
            "jwks_uri": f"{base}/jwks",
            "id_token_signing_alg_values_supported": ["RS256"],
        }

    async def _jwks(self) -> dict:
        return KeySet([self.key]).as_dict(private=False)

    async def _token(self) -> dict:
        now = int(time.time())
        claims = {
            "iss": self.issuer,
            "aud": CLIENT_ID,
            "sub": "sub-1",
            "iat": now,
            "exp": now + 300,
            "nonce": self.nonce,
            "email": "eve@example.com",
            "email_verified": True,
            "name": "Eve",
        } | self.claims
        id_token = jwt.encode({"alg": "RS256", "kid": "1"}, claims, self.signing_key)
        return {"access_token": "tok", "token_type": "Bearer", "id_token": id_token}


@pytest.fixture
async def provider(monkeypatch) -> AsyncIterator[Provider]:
    idp = Provider()
    server = uvicorn.Server(uvicorn.Config(idp.app, port=0, log_level="error", lifespan="off"))
    task = asyncio.create_task(server.serve())
    while not server.started:  # noqa: ASYNC110 - uvicorn has no event for it
        await asyncio.sleep(0.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    idp.issuer = f"http://127.0.0.1:{port}"
    monkeypatch.setattr(oidc_service, "_oauth", None)
    yield idp
    server.should_exit = True
    await task


@pytest.fixture
async def visitor(provider, database_engine) -> AsyncIterator[httpx.AsyncClient]:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        oidc_enabled=True,
        oidc_issuer=provider.issuer,
        oidc_client_id=CLIENT_ID,
        oidc_client_secret="s3cret+/%",
    )
    async with app_client(app=app) as client:
        yield client


async def _sign_in(visitor: httpx.AsyncClient, provider: Provider) -> httpx.Response:
    resp = await visitor.get("/api/auth/oidc/login")
    assert resp.status_code == 302, resp.text
    query = parse_qs(urlsplit(resp.headers["location"]).query)
    provider.nonce = query["nonce"][0]
    return await visitor.get(CALLBACK, params={"code": "c", "state": query["state"][0]})


async def _sessions(database_engine) -> int:
    async with database_engine.connect() as conn:
        return (await conn.execute(text("SELECT count(*) FROM sessions"))).scalar_one()


async def test_sign_in(visitor, provider) -> None:
    resp = await _sign_in(visitor, provider)
    assert (resp.status_code, resp.headers["location"]) == (307, "/"), resp.text
    me = await visitor.get("/api/auth/me")
    assert me.json()["email"] == "eve@example.com"


async def test_issuer_with_a_trailing_slash(visitor, provider) -> None:
    """Authentik and Auth0 end theirs with one, and it has to match exactly."""
    provider.issuer += "/"
    resp = await _sign_in(visitor, provider)
    assert resp.status_code == 307, resp.text


@pytest.mark.parametrize(
    "claims",
    [
        {"nonce": "from-another-login"},
        {"nonce": None, "nonce_supported": False},
        {"aud": "another-app"},
        {"iss": "https://elsewhere.example.com"},
        {"exp": 1},
    ],
    ids=["nonce", "nonce_supported", "audience", "issuer", "expired"],
)
async def test_id_token_not_meant_for_this_login(
    visitor, provider, database_engine, claims
) -> None:
    provider.claims = claims
    resp = await _sign_in(visitor, provider)
    assert resp.status_code == 400, resp.text
    assert await _sessions(database_engine) == 0


async def test_id_token_signed_by_someone_else(visitor, provider, database_engine) -> None:
    provider.signing_key = RSAKey.generate_key(2048, parameters={"kid": "1"})
    resp = await _sign_in(visitor, provider)
    assert resp.status_code == 400, resp.text
    assert await _sessions(database_engine) == 0


@pytest.mark.parametrize("endpoint", ["token", "jwks"])
async def test_provider_fails_during_the_callback(visitor, provider, endpoint) -> None:
    provider.broken = {endpoint}
    resp = await _sign_in(visitor, provider)
    assert resp.status_code == 400, resp.text


async def test_callback_with_a_forged_state(visitor, provider) -> None:
    resp = await visitor.get(CALLBACK, params={"code": "c", "state": "made-up"})
    assert resp.status_code == 400, resp.text


async def test_provider_is_down_when_signing_in(visitor, provider) -> None:
    provider.broken = {"openid-configuration"}
    resp = await visitor.get("/api/auth/oidc/login")
    assert resp.status_code == 502, resp.text
