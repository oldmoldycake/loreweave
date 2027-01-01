import asyncio

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.api.auth import _safe_next_path
from app.core.config import Settings, get_settings
from app.main import create_app
from app.models import Identity, User
from app.services import auth as auth_service
from app.services.oidc import (
    OidcAccountError,
    OidcIdentityRaceError,
    email_verified_claim,
    resolve_oidc_user,
)
from tests.conftest import ANA_USER, CSRF_HEADER, app_client, rows_held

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
        await db.commit()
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
        assert user.password_hash is None
        await db.commit()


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
            user = await resolve_oidc_user(
                db,
                issuer=ISSUER,
                subject=subject,
                email=email,
                email_verified=True,
                display_name="Race",
            )
            await db.commit()
            return user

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


ANA_CLAIMS = {
    "iss": ISSUER,
    "sub": "sub-ana",
    "email": ANA_USER["email"],
    "email_verified": True,
    "name": "Ana",
}
ANA_ROW = "SELECT id FROM users WHERE email = 'ana@example.com'"
ANA_LOGIN = {"email": ANA_USER["email"], "password": ANA_USER["password"]}


@pytest.fixture
async def sso(database_engine, monkeypatch):
    """An app with SSO and passwords, whose provider vouches for ANA_USER's
    address. Yields a function that makes a browser of its own for it."""
    monkeypatch.setattr(
        "app.services.oidc.get_oidc_client", lambda settings: _FakeOidcClient(claims=ANA_CLAIMS)
    )
    app = _app(oidc_enabled=True, oidc_issuer=ISSUER)
    async with app_client(app=app) as first:

        def browser() -> httpx.AsyncClient:
            return httpx.AsyncClient(
                transport=first._transport, base_url="http://test", headers=CSRF_HEADER
            )

        yield browser


async def _sso_sign_in(browser: httpx.AsyncClient) -> None:
    resp = await browser.get("/api/auth/oidc/callback")
    assert resp.status_code == 307, resp.text


async def _register_ana(browser: httpx.AsyncClient) -> None:
    resp = await browser.post("/api/auth/register", json=ANA_USER)
    assert resp.status_code == 201


async def _reset_token(engine: AsyncEngine) -> str:
    async with _sessionmaker(engine)() as db:
        user = await db.scalar(select(User).where(User.email == ANA_USER["email"]))
        return await auth_service.create_password_reset(db, user)


async def _email_change_token(engine: AsyncEngine, email: str) -> str:
    async with _sessionmaker(engine)() as db:
        user = await db.scalar(select(User).where(User.email == ANA_USER["email"]))
        return await auth_service.create_email_change(db, user, email)


async def _count(engine: AsyncEngine, table: str) -> int:
    async with engine.connect() as conn:
        return await conn.scalar(text(f"SELECT count(*) FROM {table}"))


async def test_first_sso_sign_in_ends_all_earlier_access(sso, database_engine) -> None:
    async with sso() as before, sso() as other, sso() as owner:
        await _register_ana(before)
        reset = await _reset_token(database_engine)
        await _email_change_token(database_engine, "new@example.com")

        await _sso_sign_in(owner)

        me = await owner.get("/api/auth/me")
        assert me.status_code == 200
        assert me.json()["has_password"] is False
        assert (await before.get("/api/auth/me")).status_code == 401
        assert (await other.post("/api/auth/login", json=ANA_LOGIN)).status_code == 401
        resp = await other.post(
            "/api/auth/password/reset", json={"token": reset, "new_password": "a new passphrase"}
        )
        assert resp.status_code == 400
        assert await _count(database_engine, "password_resets") == 0
        assert await _count(database_engine, "email_changes") == 0

        # Without a password, the account can still be deleted.
        resp = await owner.post("/api/auth/delete-account", json={"password": None})
        assert resp.status_code == 204, resp.text


async def test_attaching_removes_other_identities(database_engine) -> None:
    maker = _sessionmaker(database_engine)
    claim = {"issuer": ISSUER, "email": "ana@example.com", "display_name": "Ana"}
    async with maker() as db:
        await resolve_oidc_user(db, subject="unproven", email_verified=False, **claim)
        await db.commit()
    async with maker() as db:
        await resolve_oidc_user(db, subject="proven", email_verified=True, **claim)
        await db.commit()
        assert (await db.scalars(select(Identity.subject))).all() == ["proven"]
    async with maker() as db:
        with pytest.raises(OidcAccountError):
            await resolve_oidc_user(db, subject="unproven", email_verified=False, **claim)


async def test_linked_identity_sign_in_changes_nothing(sso, database_engine) -> None:
    async with sso() as owner, sso() as again:
        await _register_ana(owner)
        await _sso_sign_in(owner)
        # A password gotten back afterwards, such as by an admin's link.
        resp = await owner.post(
            "/api/auth/password/reset",
            json={
                "token": await _reset_token(database_engine),
                "new_password": ANA_USER["password"],
            },
        )
        assert resp.status_code == 204
        assert (await owner.post("/api/auth/login", json=ANA_LOGIN)).status_code == 200
        reset = await _reset_token(database_engine)

        await _sso_sign_in(again)

        assert (await owner.get("/api/auth/me")).status_code == 200
        assert (await again.get("/api/auth/me")).json()["has_password"] is True
        assert await _count(database_engine, "password_resets") == 1
        resp = await again.post(
            "/api/auth/password/reset", json={"token": reset, "new_password": "a new passphrase"}
        )
        assert resp.status_code == 204


async def test_two_first_sign_ins_at_once_into_an_existing_account(sso, database_engine) -> None:
    async with sso() as before, sso() as first, sso() as second:
        await _register_ana(before)
        async with rows_held(database_engine, f"{ANA_ROW} FOR UPDATE") as until_waiting:
            one = asyncio.create_task(_sso_sign_in(first))
            two = asyncio.create_task(_sso_sign_in(second))
            await until_waiting(2)
        await asyncio.gather(one, two)

        assert (await first.get("/api/auth/me")).status_code == 200
        assert (await second.get("/api/auth/me")).status_code == 200
        assert await _count(database_engine, "identities") == 1


async def test_address_changed_while_signing_in(sso, database_engine) -> None:
    async with sso() as before, sso() as owner:
        await _register_ana(before)
        change = "UPDATE users SET email = 'moved@example.com' WHERE email = 'ana@example.com'"
        async with rows_held(database_engine, change) as until_waiting:
            signing_in = asyncio.create_task(_sso_sign_in(owner))
            await until_waiting(1)
        await signing_in

        moved = (await before.get("/api/auth/me")).json()
        assert (moved["email"], moved["has_password"]) == ("moved@example.com", True)
        own = (await owner.get("/api/auth/me")).json()
        assert own["email"] == "ana@example.com"
        assert own["id"] != moved["id"]


async def test_password_changed_while_signing_in(sso, database_engine) -> None:
    async with sso() as before, sso() as owner:
        await _register_ana(before)
        change = "UPDATE users SET password_hash = 'changed' WHERE email = 'ana@example.com'"
        async with rows_held(database_engine, change) as until_waiting:
            signing_in = asyncio.create_task(_sso_sign_in(owner))
            await until_waiting(1)
        await signing_in

        assert (await owner.get("/api/auth/me")).json()["has_password"] is False


async def test_password_login_finished_while_signing_in(sso, database_engine) -> None:
    async with sso() as before, sso() as other, sso() as owner:
        await _register_ana(before)
        # Holds back the sign-in, but not a login, which only reads the account.
        held = f"{ANA_ROW} FOR SHARE"
        async with rows_held(database_engine, held) as until_waiting:
            signing_in = asyncio.create_task(_sso_sign_in(owner))
            await until_waiting(1)
            assert (await other.post("/api/auth/login", json=ANA_LOGIN)).status_code == 200
        await signing_in

        assert (await other.get("/api/auth/me")).status_code == 401
        assert (await owner.get("/api/auth/me")).status_code == 200


@pytest.mark.parametrize(
    ("path", "body", "answer"),
    [
        ("login", ANA_LOGIN, 401),
        (
            "password",
            {"current_password": ANA_USER["password"], "new_password": "a new passphrase"},
            403,
        ),
        ("email", {"email": "new@example.com", "password": ANA_USER["password"]}, 403),
        ("delete-account", {"password": ANA_USER["password"]}, 403),
    ],
)
async def test_old_password_checked_while_signing_in(
    sso, database_engine, path, body, answer
) -> None:
    async with sso() as before, sso() as owner:
        await _register_ana(before)
        async with rows_held(database_engine, f"{ANA_ROW} FOR UPDATE") as until_waiting:
            signing_in = asyncio.create_task(_sso_sign_in(owner))
            await until_waiting(1)
            # The password still holds when it's checked, but not after the wait.
            late = asyncio.create_task(before.post(f"/api/auth/{path}", json=body))
            await until_waiting(2)
        await signing_in

        resp = await late
        assert resp.status_code == answer, resp.text
        assert not resp.cookies
        me = (await owner.get("/api/auth/me")).json()
        assert (me["email"], me["has_password"]) == (ANA_USER["email"], False)
        assert await _count(database_engine, "sessions") == 1


async def test_reset_link_opened_while_signing_in(sso, database_engine) -> None:
    async with sso() as before, sso() as owner:
        await _register_ana(before)
        body = {"token": await _reset_token(database_engine), "new_password": "a new passphrase"}
        async with rows_held(database_engine, f"{ANA_ROW} FOR UPDATE") as until_waiting:
            signing_in = asyncio.create_task(_sso_sign_in(owner))
            await until_waiting(1)
            reset = asyncio.create_task(before.post("/api/auth/password/reset", json=body))
            await until_waiting(2)
        await signing_in

        assert (await reset).status_code == 400
        assert (await owner.get("/api/auth/me")).json()["has_password"] is False


async def test_address_confirmed_while_signing_in(sso, database_engine) -> None:
    async with sso() as before, sso() as owner:
        await _register_ana(before)
        body = {"token": await _email_change_token(database_engine, "new@example.com")}
        async with rows_held(database_engine, f"{ANA_ROW} FOR UPDATE") as until_waiting:
            signing_in = asyncio.create_task(_sso_sign_in(owner))
            await until_waiting(1)
            confirm = asyncio.create_task(before.post("/api/auth/email/confirm", json=body))
            await until_waiting(2)
        await signing_in

        assert (await confirm).status_code == 400
        assert (await owner.get("/api/auth/me")).json()["email"] == "ana@example.com"


# Another identity at the provider that arrives with Ana's address.
OLD_CLAIMS = {**ANA_CLAIMS, "sub": "sub-old"}


def _provider_says(monkeypatch, claims: dict) -> None:
    """For the sign-ins that start from now on."""
    monkeypatch.setattr(
        "app.services.oidc.get_oidc_client", lambda settings: _FakeOidcClient(claims=claims)
    )


@pytest.mark.parametrize(
    ("verified", "answer"),
    # Unverified, it may not lead into the account again. Verified, it is a
    # first sign-in once more.
    [(False, 403), (True, 307)],
)
async def test_identity_removed_while_it_signs_in(
    sso, database_engine, monkeypatch, verified: bool, answer: int
) -> None:
    async with sso() as old, sso() as old_too, sso() as old_third, sso() as owner:
        _provider_says(monkeypatch, {**OLD_CLAIMS, "email_verified": False})
        await _sso_sign_in(old)  # makes the account and links the identity

        # The owner's sign-in stops halfway, at this session, holding the account.
        async with rows_held(database_engine, "SELECT id FROM sessions FOR UPDATE") as waits:
            _provider_says(monkeypatch, ANA_CLAIMS)
            signing_in = asyncio.create_task(_sso_sign_in(owner))
            await waits(1)
            _provider_says(monkeypatch, {**OLD_CLAIMS, "email_verified": verified})
            late = []
            for waiting, browser in enumerate((old_too, old_third), start=2):
                late.append(asyncio.create_task(browser.get("/api/auth/oidc/callback")))
                await waits(waiting)
        await signing_in

        assert [(await task).status_code for task in late] == [answer, answer]
        assert await _count(database_engine, "users") == 1
        assert await _count(database_engine, "identities") == 1
        if not verified:
            assert (await old_too.get("/api/auth/me")).status_code == 401
            assert (await old_third.get("/api/auth/me")).status_code == 401
            assert await _count(database_engine, "sessions") == 1
            assert (await owner.get("/api/auth/me")).status_code == 200


async def test_two_identities_sign_in_to_one_account_at_once(
    sso, database_engine, monkeypatch
) -> None:
    async with sso() as before, sso() as old, sso() as owner:
        await _register_ana(before)
        async with rows_held(database_engine, f"{ANA_ROW} FOR UPDATE") as waits:
            _provider_says(monkeypatch, OLD_CLAIMS)
            first = asyncio.create_task(_sso_sign_in(old))
            await waits(1)
            _provider_says(monkeypatch, ANA_CLAIMS)
            second = asyncio.create_task(_sso_sign_in(owner))
            await waits(2)
        await asyncio.gather(first, second)

        # The later one took over, so the earlier one's session is gone.
        assert (await old.get("/api/auth/me")).status_code == 401
        assert (await owner.get("/api/auth/me")).status_code == 200
        assert await _count(database_engine, "sessions") == 1


async def test_an_identity_gets_no_session_after_another_took_its_place(
    sso, database_engine, monkeypatch
) -> None:
    async with sso() as before, sso() as old, sso() as old_too, sso() as owner:
        await _register_ana(before)
        signing_in = []
        async with rows_held(database_engine, f"{ANA_ROW} FOR UPDATE") as waits:
            for browser, claims in ((old, OLD_CLAIMS), (old_too, OLD_CLAIMS), (owner, ANA_CLAIMS)):
                _provider_says(monkeypatch, claims)
                signing_in.append(asyncio.create_task(_sso_sign_in(browser)))
                await waits(len(signing_in))
        await asyncio.gather(*signing_in)

        assert (await old.get("/api/auth/me")).status_code == 401
        assert (await old_too.get("/api/auth/me")).status_code == 401
        assert (await owner.get("/api/auth/me")).status_code == 200
        assert await _count(database_engine, "sessions") == 1


def _pause_first_session(monkeypatch) -> tuple[asyncio.Event, asyncio.Event]:
    """(set once the first session is about to be stored, to be set to let it)"""
    create_session = auth_service.create_session
    reached, resume = asyncio.Event(), asyncio.Event()

    async def pause_the_first(*args, **kwargs) -> str:
        if not reached.is_set():
            reached.set()
            await resume.wait()
        return await create_session(*args, **kwargs)

    monkeypatch.setattr("app.services.auth.create_session", pause_the_first)
    return reached, resume


async def test_sign_in_before_a_registered_account_has_its_session(
    sso, database_engine, monkeypatch
) -> None:
    reached, resume = _pause_first_session(monkeypatch)
    async with sso() as before, sso() as owner:
        registering = asyncio.create_task(before.post("/api/auth/register", json=ANA_USER))
        async with asyncio.timeout(5):
            await reached.wait()
        # Stops the sign-in halfway, when it has locked the account.
        held = "LOCK TABLE identities IN SHARE MODE"
        async with rows_held(database_engine, held) as until_waiting:
            signing_in = asyncio.create_task(_sso_sign_in(owner))
            await until_waiting(1)
            resume.set()
            await until_waiting(2)
        await signing_in

        resp = await registering
        assert resp.status_code == 401, resp.text
        assert resp.json()["detail"] == "This account has just switched to SSO; log in with that"
        assert not resp.cookies
        assert (await owner.get("/api/auth/me")).json()["has_password"] is False
        assert await _count(database_engine, "users") == 1
        assert await _count(database_engine, "sessions") == 1


@pytest.mark.parametrize("linked", [False, True])
async def test_account_deleted_while_signing_in(sso, database_engine, linked: bool) -> None:
    async with sso() as before, sso() as owner:
        await _register_ana(before)
        if linked:
            await _sso_sign_in(before)
        old = (await before.get("/api/auth/me")).json()
        async with rows_held(database_engine, "DELETE FROM users") as until_waiting:
            signing_in = asyncio.create_task(_sso_sign_in(owner))
            await until_waiting(1)
        await signing_in

        me = (await owner.get("/api/auth/me")).json()
        assert me["email"] == old["email"]
        assert me["id"] != old["id"]


async def test_sign_in_before_a_new_account_has_its_session(
    sso, database_engine, monkeypatch
) -> None:
    reached, resume = _pause_first_session(monkeypatch)
    async with sso() as old, sso() as owner:
        _provider_says(monkeypatch, {**OLD_CLAIMS, "email_verified": False})
        making = asyncio.create_task(_sso_sign_in(old))  # makes the account
        async with asyncio.timeout(5):
            await reached.wait()
        _provider_says(monkeypatch, ANA_CLAIMS)
        async with rows_held(database_engine, "SELECT 1") as waits:  # holds nothing
            meanwhile = asyncio.create_task(owner.get("/api/auth/oidc/callback"))
            waiting = asyncio.create_task(waits(1))
            await asyncio.wait({meanwhile, waiting}, return_when=asyncio.FIRST_COMPLETED)
            waiting.cancel()
        resume.set()
        await making

        # Told to try again, and that takes the account over.
        assert (await meanwhile).status_code == 409
        await _sso_sign_in(owner)
        assert (await old.get("/api/auth/me")).status_code == 401
        assert (await owner.get("/api/auth/me")).status_code == 200
        assert await _count(database_engine, "sessions") == 1
