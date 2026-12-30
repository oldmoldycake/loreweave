import asyncio

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.api.auth import _safe_next_path
from app.core.config import Settings, get_settings
from app.main import create_app
from app.models import Identity
from app.services.oidc import (
    OidcAccountError,
    OidcIdentityRaceError,
    email_verified_claim,
    resolve_oidc_user,
)
from tests.conftest import app_client

ISSUER = "https://idp.example.com"


def _sessionmaker(engine: AsyncEngine):
    return async_sessionmaker(engine, expire_on_commit=False)


async def test_new_user_created_with_null_password(database_engine) -> None:
    async with _sessionmaker(database_engine)() as db:
        user = await resolve_oidc_user(
            db,
            issuer=ISSUER,
            subject="sub-1",
            email="Eve@Example.com",
            email_verified=True,
            display_name="Eve",
        )
        assert user.email == "eve@example.com"
        assert user.password_hash is None
        assert user.is_admin is True  # first user on an empty instance
        identity = await db.scalar(select(Identity))
        assert (identity.issuer, identity.subject) == (ISSUER, "sub-1")
        assert identity.user_id == user.id


async def test_identity_match_wins_even_if_email_changed(
    database_engine,
) -> None:
    maker = _sessionmaker(database_engine)
    async with maker() as db:
        first = await resolve_oidc_user(
            db,
            issuer=ISSUER,
            subject="sub-1",
            email="eve@example.com",
            email_verified=True,
            display_name="Eve",
        )
    async with maker() as db:
        again = await resolve_oidc_user(
            db,
            issuer=ISSUER,
            subject="sub-1",
            email="renamed@example.com",
            email_verified=True,
            display_name="Eve",
        )
        assert again.id == first.id  # (issuer, sub) is the join key
        assert again.email == "eve@example.com"  # email NOT rewritten


async def test_verified_email_attaches_to_existing_account(client, database_engine) -> None:
    resp = await client.post(
        "/api/auth/register",
        json={
            "email": "ana@example.com",
            "password": "correct horse battery",
            "display_name": "Ana",
        },
    )
    assert resp.status_code == 201
    ana_id = resp.json()["id"]
    async with _sessionmaker(database_engine)() as db:
        user = await resolve_oidc_user(
            db,
            issuer=ISSUER,
            subject="sub-ana",
            email="ANA@example.com",
            email_verified=True,
            display_name="Ana P.",
        )
        assert str(user.id) == ana_id  # attached, not duplicated
        assert user.password_hash is not None  # password login still works


async def test_unverified_email_collision_rejected(client, database_engine) -> None:
    resp = await client.post(
        "/api/auth/register",
        json={
            "email": "ana@example.com",
            "password": "correct horse battery",
            "display_name": "Ana",
        },
    )
    assert resp.status_code == 201
    async with _sessionmaker(database_engine)() as db:
        with pytest.raises(OidcAccountError):
            await resolve_oidc_user(
                db,
                issuer=ISSUER,
                subject="sub-x",
                email="ana@example.com",
                email_verified=False,
                display_name="Mallory",
            )
    # No half-written identity survives the rollback.
    async with database_engine.connect() as conn:
        count = (await conn.execute(text("SELECT count(*) FROM identities"))).scalar_one()
    assert count == 0


async def test_concurrent_identical_logins_race_to_409_not_403(
    database_engine,
) -> None:
    """Two concurrent OIDC callbacks presenting the SAME brand-new, verified
    (issuer, subject, email): whichever loses the DB race must fail with
    OidcIdentityRaceError (409, retry-safe) — never OidcAccountError (403).
    There is no untrusted claim in play; both requests presented the exact
    same verified identity, so the loser just needs to retry (and on retry
    the identity lookup will now find the winner's row).

    The exact interleaving of two real asyncpg connections isn't fully
    deterministic, so this asserts on the DB's final invariants (exactly one
    user, exactly one identity) rather than on which coroutine "wins".
    """
    maker = _sessionmaker(database_engine)
    email = "race@example.com"
    subject = "sub-race"

    async def _attempt():
        async with maker() as db:
            return await resolve_oidc_user(
                db,
                issuer=ISSUER,
                subject=subject,
                email=email,
                email_verified=True,
                display_name="Race",
            )

    results = await asyncio.gather(_attempt(), _attempt(), return_exceptions=True)
    successes = [r for r in results if not isinstance(r, BaseException)]
    failures = [r for r in results if isinstance(r, BaseException)]
    for exc in failures:
        assert isinstance(exc, OidcIdentityRaceError)
    assert len(successes) >= 1

    async with database_engine.connect() as conn:
        user_count = (
            await conn.execute(text("SELECT count(*) FROM users WHERE email = :e"), {"e": email})
        ).scalar_one()
        identity_count = (
            await conn.execute(
                text("SELECT count(*) FROM identities WHERE issuer = :i AND subject = :s"),
                {"i": ISSUER, "s": subject},
            )
        ).scalar_one()
    assert user_count == 1
    assert identity_count == 1


async def test_missing_email_rejected(database_engine) -> None:
    async with _sessionmaker(database_engine)() as db:
        with pytest.raises(OidcAccountError):
            await resolve_oidc_user(
                db,
                issuer=ISSUER,
                subject="sub-1",
                email=None,
                email_verified=False,
                display_name="Ghost",
            )


async def test_second_user_is_not_admin(database_engine) -> None:
    maker = _sessionmaker(database_engine)
    async with maker() as db:
        first = await resolve_oidc_user(
            db,
            issuer=ISSUER,
            subject="sub-1",
            email="a@example.com",
            email_verified=True,
            display_name="A",
        )
        second = await resolve_oidc_user(
            db,
            issuer=ISSUER,
            subject="sub-2",
            email="b@example.com",
            email_verified=True,
            display_name="",
        )
        assert first.is_admin is True
        assert second.is_admin is False
        assert second.display_name == "b"  # email local-part fallback


def _app(**overrides):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(**overrides)
    return app


async def test_auth_config_default(client) -> None:
    resp = await client.get("/api/auth/config")
    assert resp.status_code == 200
    assert resp.json() == {
        "password_auth": True,
        "sign_up": "open",
        "password_reset_email": False,
        "email_change": "at_once",
        "oidc": {"enabled": False, "provider_name": "SSO"},
    }


async def test_auth_config_reflects_flags(database_engine) -> None:
    app = _app(
        oidc_enabled=True,
        oidc_provider_name="Keycloak",
        password_auth_enabled=False,
    )
    async with app_client(app=app) as c:
        assert (await c.get("/api/auth/config")).json() == {
            "password_auth": False,
            "sign_up": "off",
            "password_reset_email": False,
            "email_change": "off",
            "oidc": {"enabled": True, "provider_name": "Keycloak"},
        }


async def test_oidc_routes_404_when_disabled(client) -> None:
    assert (await client.get("/api/auth/oidc/login")).status_code == 404
    assert (await client.get("/api/auth/oidc/callback")).status_code == 404


@pytest.mark.parametrize(
    ("candidate", "expected"),
    [
        (None, None),
        ("", None),
        ("/dashboard", "/dashboard"),
        ("/dashboard?x=1#y", "/dashboard?x=1#y"),
        ("//evil.com", None),  # protocol-relative
        ("///evil.com", None),
        ("/\\evil.com", None),  # backslash normalizes to '/' in browsers
        ("/foo\\bar", None),
        ("http://evil.com", None),
        ("https://evil.com/path", None),
        ("evil.com", None),  # no leading slash
    ],
)
def test_safe_next_path(candidate: str | None, expected: str | None) -> None:
    assert _safe_next_path(candidate) == expected


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (True, True),  # the only spec-compliant verified form
        ("true", True),  # tolerated real-world string variant
        ("True", True),
        ("TRUE", True),
        (False, False),
        ("false", False),  # documented IdP non-compliance: bool("false") is True!
        ("False", False),
        (None, False),  # claim missing
        (1, False),  # not on the allowlist — no numeric coercion
        ("1", False),
        (0, False),
        ("", False),
        ("yes", False),
    ],
)
def test_email_verified_claim_strict_allowlist(value: object, expected: bool) -> None:
    assert email_verified_claim(value) is expected


class _FakeOidcClient:
    """Stub for the Authlib client seam (oidc_service.get_oidc_client).

    `claims` given -> authorize_access_token returns them as id_token
    userinfo (no userinfo endpoint call). `claims` omitted -> the token has
    no userinfo, forcing the callback onto the userinfo() fallback, which
    raises httpx.HTTPStatusError like Authlib's raise_for_status does on a
    non-2xx provider response.
    """

    def __init__(self, claims: dict | None = None) -> None:
        self._claims = claims

    async def authorize_access_token(self, request) -> dict:
        if self._claims is not None:
            return {"access_token": "tok", "userinfo": self._claims}
        return {"access_token": "tok"}

    async def userinfo(self, *, token) -> dict:
        req = httpx.Request("GET", f"{ISSUER}/userinfo")
        raise httpx.HTTPStatusError(
            "userinfo failed",
            request=req,
            response=httpx.Response(502, request=req),
        )


async def test_callback_userinfo_failure_is_controlled_400(database_engine, monkeypatch) -> None:
    """Authlib's userinfo() raises httpx.HTTPStatusError (NOT OAuthError) on
    a non-2xx provider response; it must surface as a controlled 400, not an
    unhandled exception, and no session may be minted."""
    monkeypatch.setattr("app.services.oidc.get_oidc_client", lambda settings: _FakeOidcClient())
    app = _app(oidc_enabled=True, oidc_issuer=ISSUER)
    async with app_client(app=app) as c:
        resp = await c.get("/api/auth/oidc/callback")
    assert resp.status_code == 400
    assert "loreweave_session" not in resp.cookies
    async with database_engine.connect() as conn:
        sessions = (await conn.execute(text("SELECT count(*) FROM sessions"))).scalar_one()
    assert sessions == 0


class _MalformedUserinfoOidcClient(_FakeOidcClient):
    """userinfo() fallback path, but the IdP responds 200 with a non-JSON
    body: Authlib's resp.json() raises a plain ValueError
    (json.JSONDecodeError is a ValueError subclass), NOT httpx.HTTPError and
    NOT OAuthError."""

    async def userinfo(self, *, token) -> dict:
        raise ValueError("not json")


async def test_callback_malformed_userinfo_json_is_controlled_400(
    database_engine, monkeypatch
) -> None:
    """A 200 response with a non-JSON body makes Authlib's resp.json() raise
    ValueError (json.JSONDecodeError) — neither OAuthError nor
    httpx.HTTPError. Must land on the same controlled 400 as other userinfo
    failures, not an unhandled 500."""
    monkeypatch.setattr(
        "app.services.oidc.get_oidc_client",
        lambda settings: _MalformedUserinfoOidcClient(),
    )
    app = _app(oidc_enabled=True, oidc_issuer=ISSUER)
    async with app_client(app=app) as c:
        resp = await c.get("/api/auth/oidc/callback")
    assert resp.status_code == 400
    assert "loreweave_session" not in resp.cookies
    async with database_engine.connect() as conn:
        sessions = (await conn.execute(text("SELECT count(*) FROM sessions"))).scalar_one()
    assert sessions == 0


async def test_callback_string_false_email_verified_is_not_trusted(
    client, database_engine, monkeypatch
) -> None:
    """An IdP emitting email_verified as the STRING "false" (documented
    non-compliance) must be treated as unverified: colliding with an
    existing account -> 403 refusal, never a silent attach."""
    resp = await client.post(
        "/api/auth/register",
        json={
            "email": "ana@example.com",
            "password": "correct horse battery",
            "display_name": "Ana",
        },
    )
    assert resp.status_code == 201
    claims = {
        "iss": ISSUER,
        "sub": "sub-mallory",
        "email": "ana@example.com",
        "email_verified": "false",
        "name": "Mallory",
    }
    monkeypatch.setattr(
        "app.services.oidc.get_oidc_client",
        lambda settings: _FakeOidcClient(claims=claims),
    )
    app = _app(oidc_enabled=True, oidc_issuer=ISSUER)
    async with app_client(app=app) as c:
        resp = await c.get("/api/auth/oidc/callback")
    assert resp.status_code == 403
    assert "loreweave_session" not in resp.cookies
    async with database_engine.connect() as conn:
        identities = (await conn.execute(text("SELECT count(*) FROM identities"))).scalar_one()
    assert identities == 0  # Ana's account was NOT silently taken over
