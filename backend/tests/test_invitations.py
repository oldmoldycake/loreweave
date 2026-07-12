import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.config import Settings, get_settings
from app.main import create_app
from app.services.email import get_email_sender
from tests.conftest import CSRF_HEADER, app_client


async def _invite(
    client: httpx.AsyncClient, world: dict, email: str = "bob@example.com",
    role: str = "editor",
) -> dict:
    resp = await client.post(
        f"/api/worlds/{world['id']}/invitations",
        json={"email": email, "role": role},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_create_returns_token_and_join_url_once(client, world) -> None:
    created = await _invite(client, world, email="Bob@Example.com")
    assert created["email"] == "bob@example.com"  # normalized lowercase
    assert created["role"] == "editor"
    assert created["email_sent"] is False  # no SMTP configured
    assert created["join_url"].endswith(f"/join/{created['token']}")
    # The pending list NEVER repeats the token.
    [pending] = (
        await client.get(f"/api/worlds/{world['id']}/invitations")
    ).json()
    assert pending["id"] == created["id"]
    assert "token" not in pending and "join_url" not in pending


async def test_token_stored_hashed(client, world, database_engine) -> None:
    created = await _invite(client, world)
    async with database_engine.connect() as conn:
        stored = (
            await conn.execute(text("SELECT token_hash FROM invitations"))
        ).scalar_one()
    assert stored != created["token"]
    assert len(stored) == 64  # sha256 hex, session-token rule


async def test_only_owner_manages_invitations(
    client, world, bob, grant_role
) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    url = f"/api/worlds/{world['id']}/invitations"
    body = {"email": "x@example.com", "role": "viewer"}
    assert (await bob_client.post(url, json=body)).status_code == 403
    assert (await bob_client.get(url)).status_code == 403


async def test_inviting_an_existing_member_409(
    client, world, bob, grant_role
) -> None:
    _, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "viewer")
    resp = await client.post(
        f"/api/worlds/{world['id']}/invitations",
        json={"email": "bob@example.com", "role": "editor"},
    )
    assert resp.status_code == 409


async def test_public_preview_shape(client, world) -> None:
    created = await _invite(client, world, email="frodo@shire.me", role="viewer")
    # Fresh client: NO auth cookie — the preview is public by design.
    async with app_client() as anon:
        resp = await anon.get(f"/api/invitations/{created['token']}")
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "world_name": "Aria",
        "role": "viewer",
        "inviter_display_name": "Ana",
        "email_hint": "f…@shire.me",
    }


async def test_preview_404_for_bad_expired_or_revoked(
    client, world, database_engine: AsyncEngine
) -> None:
    async with app_client() as anon:
        assert (await anon.get("/api/invitations/not-a-token")).status_code == 404

    expired = await _invite(client, world, email="late@example.com")
    async with database_engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE invitations SET expires_at = now() - interval '1 hour'"
                " WHERE id = :i"
            ),
            {"i": expired["id"]},
        )
    revoked = await _invite(client, world, email="gone@example.com")
    resp = await client.delete(
        f"/api/worlds/{world['id']}/invitations/{revoked['id']}"
    )
    assert resp.status_code == 204
    async with app_client() as anon:
        assert (
            await anon.get(f"/api/invitations/{expired['token']}")
        ).status_code == 404
        assert (
            await anon.get(f"/api/invitations/{revoked['token']}")
        ).status_code == 404


async def test_accept_requires_auth(client, world) -> None:
    created = await _invite(client, world)
    async with app_client(headers=CSRF_HEADER) as anon:
        resp = await anon.post(f"/api/invitations/{created['token']}/accept")
    assert resp.status_code == 401


async def test_accept_grants_membership_and_burns_token(
    client, world, bob, database_engine: AsyncEngine
) -> None:
    bob_client, bob_user = bob
    created = await _invite(client, world, role="editor")
    assert (await bob_client.get(f"/api/worlds/{world['id']}")).status_code == 404
    resp = await bob_client.post(f"/api/invitations/{created['token']}/accept")
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"world_id": world["id"]}
    # Membership is live (role verified via SQL — WorldOut.role is Task 2's
    # field and this burst task must not depend on it).
    assert (await bob_client.get(f"/api/worlds/{world['id']}")).status_code == 200
    async with database_engine.connect() as conn:
        role = (
            await conn.execute(
                text(
                    "SELECT role FROM world_members"
                    " WHERE world_id = :w AND user_id = :u"
                ),
                {"w": world["id"], "u": bob_user["id"]},
            )
        ).scalar_one()
    assert role == "editor"
    # Accepted tokens are burned: preview and re-accept both 404.
    assert (
        await bob_client.get(f"/api/invitations/{created['token']}")
    ).status_code == 404
    assert (
        await bob_client.post(f"/api/invitations/{created['token']}/accept")
    ).status_code == 404
    # ...and the pending list no longer shows it.
    assert (await client.get(f"/api/worlds/{world['id']}/invitations")).json() == []


async def test_accept_when_already_member_409(
    client, world, bob, grant_role
) -> None:
    bob_client, bob_user = bob
    # Invite BEFORE Bob is a member (else create's courtesy check would 409
    # here instead — that path is covered by test_inviting_an_existing_
    # member_409). Granting membership after simulates a race: Bob joins by
    # some other route between invite creation and accepting this token.
    created = await _invite(client, world)
    await grant_role(world["id"], bob_user["id"], "viewer")
    resp = await bob_client.post(f"/api/invitations/{created['token']}/accept")
    assert resp.status_code == 409
    # The 409 must NOT burn the token (rollback keeps it pending).
    [pending] = (
        await client.get(f"/api/worlds/{world['id']}/invitations")
    ).json()
    assert pending["id"] == created["id"]


async def test_any_account_may_accept_a_valid_token(client, world) -> None:
    # DELIBERATE: the email addresses delivery, the token authorizes.
    created = await _invite(client, world, email="dave@example.com")
    async with app_client(headers=CSRF_HEADER) as carol:
        resp = await carol.post(
            "/api/auth/register",
            json={"email": "carol@example.com", "password": "carols passphrase",
                  "display_name": "Carol"},
        )
        assert resp.status_code == 201
        resp = await carol.post(f"/api/invitations/{created['token']}/accept")
        assert resp.status_code == 200, resp.text
        assert (await carol.get(f"/api/worlds/{world['id']}")).status_code == 200


async def test_smtp_configured_sends_background_email(database_engine) -> None:
    """SMTP on ⇒ email_sent true and the sender seam is invoked with the
    join URL. The seam is a dependency override — no monkeypatching."""
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        smtp_host="mail.example.com", smtp_from="loreweave@example.com"
    )
    sent: list[dict] = []

    async def record_send(settings, **kwargs) -> None:
        sent.append(kwargs)

    app.dependency_overrides[get_email_sender] = lambda: record_send
    async with app_client(headers=CSRF_HEADER, app=app) as c:
        resp = await c.post(
            "/api/auth/register",
            json={"email": "ana2@example.com", "password": "a fine passphrase",
                  "display_name": "Ana"},
        )
        assert resp.status_code == 201
        world = (await c.post("/api/worlds", json={"name": "Aria"})).json()
        created = (
            await c.post(
                f"/api/worlds/{world['id']}/invitations",
                json={"email": "bob@example.com", "role": "viewer"},
            )
        ).json()
    assert created["email_sent"] is True
    assert sent == [{
        "to": "bob@example.com",
        "world_name": "Aria",
        "inviter_name": "Ana",
        "join_url": created["join_url"],
    }]


async def test_smtp_failure_never_breaks_the_response(database_engine) -> None:
    """Delivery is fire-and-forget: a sender that raises must not turn the
    201 into an error (BackgroundTask exceptions otherwise propagate through
    the ASGI stack). The invitation itself already succeeded."""
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        smtp_host="mail.example.com", smtp_from="loreweave@example.com"
    )

    async def explode(settings, **kwargs) -> None:
        raise RuntimeError("SMTP down")

    app.dependency_overrides[get_email_sender] = lambda: explode
    async with app_client(headers=CSRF_HEADER, app=app) as c:
        resp = await c.post(
            "/api/auth/register",
            json={"email": "ana3@example.com", "password": "a fine passphrase",
                  "display_name": "Ana"},
        )
        assert resp.status_code == 201
        world = (await c.post("/api/worlds", json={"name": "Weft"})).json()
        resp = await c.post(
            f"/api/worlds/{world['id']}/invitations",
            json={"email": "bob@example.com", "role": "viewer"},
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()["email_sent"] is True
