import asyncio
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.config import Settings, get_settings
from app.main import create_app
from app.services import invitations as invitations_service
from app.services.email import get_email_sender
from tests.conftest import ANA_USER, BOB_USER, CSRF_HEADER, app_client, rows_held

HOLD_WORLD = "SELECT id FROM worlds WHERE id = :w FOR UPDATE"


def _create(
    client: httpx.AsyncClient, world: dict, email: str = "bob@example.com", role: str = "editor"
):
    return client.post(
        f"/api/worlds/{world['id']}/invitations", json={"email": email, "role": role}
    )


async def _invite(
    client: httpx.AsyncClient,
    world: dict,
    email: str = "bob@example.com",
    role: str = "editor",
) -> dict:
    resp = await _create(client, world, email, role)
    assert resp.status_code == 201, resp.text
    return resp.json()


def _preview(client: httpx.AsyncClient, invitation: dict):
    return client.post("/api/invitations/preview", json={"token": invitation["token"]})


def _accept(client: httpx.AsyncClient, invitation: dict):
    return client.post("/api/invitations/accept", json={"token": invitation["token"]})


async def _pending(client: httpx.AsyncClient, world: dict) -> list[tuple[str, str]]:
    rows = (await client.get(f"/api/worlds/{world['id']}/invitations")).json()
    return [(row["email"], row["role"]) for row in rows]


async def _roles(client: httpx.AsyncClient, world: dict) -> dict[str, str]:
    rows = (await client.get(f"/api/worlds/{world['id']}/members")).json()
    return {row["display_name"]: row["role"] for row in rows}


async def test_create_returns_token_and_join_url_once(client, world) -> None:
    created = await _invite(client, world, email="Bob@Example.com")
    assert created["email"] == "bob@example.com"  # normalized lowercase
    assert created["role"] == "editor"
    assert created["email_sent"] is False  # no SMTP configured
    # Behind the '#', where browsers don't send it to any server.
    join_url = urlsplit(created["join_url"])
    assert (join_url.path, join_url.query) == ("/join", "")
    assert join_url.fragment == created["token"]
    # The pending list NEVER repeats the token.
    [pending] = (await client.get(f"/api/worlds/{world['id']}/invitations")).json()
    assert pending["id"] == created["id"]
    assert "token" not in pending and "join_url" not in pending


async def test_token_stored_hashed(client, world, database_engine) -> None:
    created = await _invite(client, world)
    async with database_engine.connect() as conn:
        stored = (await conn.execute(text("SELECT token_hash FROM invitations"))).scalar_one()
    assert stored != created["token"]
    assert len(stored) == 64  # sha256 hex, session-token rule


async def test_only_owner_manages_invitations(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    url = f"/api/worlds/{world['id']}/invitations"
    body = {"email": "x@example.com", "role": "viewer"}
    assert (await bob_client.post(url, json=body)).status_code == 403
    assert (await bob_client.get(url)).status_code == 403


async def test_inviting_an_existing_member_409(client, world, bob, grant_role) -> None:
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
    async with app_client(headers=CSRF_HEADER) as anon:
        resp = await _preview(anon, created)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "world_name": "Aria",
        "role": "viewer",
        "inviter_display_name": "Ana",
        "email_hint": "f…@shire.me",
    }


async def test_404_for_bad_expired_or_revoked(client, world, bob, database_engine) -> None:
    bob_client, _ = bob
    expired = await _invite(client, world, email="late@example.com")
    async with database_engine.begin() as conn:
        await conn.execute(
            text("UPDATE invitations SET expires_at = now() - interval '1 hour' WHERE id = :i"),
            {"i": expired["id"]},
        )
    revoked = await _invite(client, world, email="gone@example.com")
    resp = await client.delete(f"/api/worlds/{world['id']}/invitations/{revoked['id']}")
    assert resp.status_code == 204
    for invitation in ({"token": "not-a-token"}, expired, revoked):
        assert (await _preview(bob_client, invitation)).status_code == 404
        assert (await _accept(bob_client, invitation)).status_code == 404


async def test_accept_requires_auth(client, world) -> None:
    created = await _invite(client, world)
    async with app_client(headers=CSRF_HEADER) as anon:
        assert (await _accept(anon, created)).status_code == 401


async def test_accept_grants_membership_and_burns_token(
    client, world, bob, database_engine: AsyncEngine
) -> None:
    bob_client, bob_user = bob
    created = await _invite(client, world, role="editor")
    assert (await bob_client.get(f"/api/worlds/{world['id']}")).status_code == 404
    resp = await _accept(bob_client, created)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"world_id": world["id"]}
    # Membership is live (role verified via SQL — WorldOut.role is Task 2's
    # field and this burst task must not depend on it).
    assert (await bob_client.get(f"/api/worlds/{world['id']}")).status_code == 200
    async with database_engine.connect() as conn:
        role = (
            await conn.execute(
                text("SELECT role FROM world_members WHERE world_id = :w AND user_id = :u"),
                {"w": world["id"], "u": bob_user["id"]},
            )
        ).scalar_one()
    assert role == "editor"
    # Accepted tokens are burned: preview and re-accept both 404.
    assert (await _preview(bob_client, created)).status_code == 404
    assert (await _accept(bob_client, created)).status_code == 404
    # ...and the pending list no longer shows it.
    assert (await client.get(f"/api/worlds/{world['id']}/invitations")).json() == []


async def test_accept_when_already_member_409(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    # Invite BEFORE Bob is a member (else create's courtesy check would 409
    # here instead — that path is covered by test_inviting_an_existing_
    # member_409). Granting membership after simulates a race: Bob joins by
    # some other route between invite creation and accepting this token.
    created = await _invite(client, world)
    await grant_role(world["id"], bob_user["id"], "viewer")
    resp = await _accept(bob_client, created)
    assert resp.status_code == 409
    # The 409 must NOT burn the token (rollback keeps it pending).
    [pending] = (await client.get(f"/api/worlds/{world['id']}/invitations")).json()
    assert pending["id"] == created["id"]


async def test_any_account_may_accept_a_valid_token(client, world) -> None:
    # DELIBERATE: the email addresses delivery, the token authorizes.
    created = await _invite(client, world, email="dave@example.com")
    async with app_client(headers=CSRF_HEADER) as carol:
        resp = await carol.post(
            "/api/auth/register",
            json={
                "email": "carol@example.com",
                "password": "carols passphrase",
                "display_name": "Carol",
            },
        )
        assert resp.status_code == 201
        resp = await _accept(carol, created)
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
            json={
                "email": "ana2@example.com",
                "password": "a fine passphrase",
                "display_name": "Ana",
            },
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
    assert sent == [
        {
            "to": "bob@example.com",
            "world_name": "Aria",
            "inviter_name": "Ana",
            "join_url": created["join_url"],
        }
    ]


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
            json={
                "email": "ana3@example.com",
                "password": "a fine passphrase",
                "display_name": "Ana",
            },
        )
        assert resp.status_code == 201
        world = (await c.post("/api/worlds", json={"name": "Weft"})).json()
        resp = await c.post(
            f"/api/worlds/{world['id']}/invitations",
            json={"email": "bob@example.com", "role": "viewer"},
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()["email_sent"] is True


async def test_addresses_from_before_still_work(client, world, bob) -> None:
    """For pages that were open before the token moved into the body."""
    bob_client, _ = bob
    created = await _invite(client, world)
    url = f"/api/invitations/{created['token']}"
    async with app_client() as anon:
        resp = await anon.get(url)
    assert (resp.status_code, resp.json()["world_name"]) == (200, "Aria")
    resp = await bob_client.post(f"{url}/accept")
    assert (resp.status_code, resp.json()) == (200, {"world_id": world["id"]})
    assert (await bob_client.post(f"{url}/accept")).status_code == 404
    assert (await bob_client.get(url)).status_code == 404


# --- one person, once


@pytest.mark.parametrize("takes_turns", [True, False])
async def test_only_one_of_many_gets_in(
    client, world, database_engine, monkeypatch, takes_turns
) -> None:
    """The lock on the world has them take turns. Without it, claiming the
    invitation still lets only one in."""
    hold = HOLD_WORLD
    if not takes_turns:
        hold = "SELECT id FROM invitations WHERE world_id = :w FOR UPDATE"

        async def no_lock(db, world) -> None:
            pass

        monkeypatch.setattr(invitations_service, "lock_membership", no_lock)
    created = await _invite(client, world)
    app = create_app()
    async with app_client(headers=CSRF_HEADER, app=app) as first:
        people = [first] + [
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test", headers=CSRF_HEADER
            )
            for _ in range(7)
        ]
        for i, person in enumerate(people):
            body = {**BOB_USER, "email": f"guest{i}@example.com", "display_name": f"Guest {i}"}
            assert (await person.post("/api/auth/register", json=body)).status_code == 201
        async with rows_held(database_engine, hold, w=world["id"]) as until_waiting:
            answers = [asyncio.create_task(_accept(person, created)) for person in people]
            await until_waiting(8)
        codes = sorted([(await answer).status_code for answer in answers])
        for person in people[1:]:
            await person.aclose()
    assert codes == [200] + [404] * 7
    assert sorted((await _roles(client, world)).values()) == ["editor", "owner"]


async def test_a_new_invitation_replaces_the_last_one(client, world, bob) -> None:
    bob_client, _ = bob
    other = (await client.post("/api/worlds", json={"name": "Other"})).json()
    elsewhere = await _invite(client, other)
    await _invite(client, world, email="carol@example.com")
    first = await _invite(client, world, role="editor")
    second = await _invite(client, world, email="Bob@Example.com", role="viewer")
    assert await _pending(client, world) == [
        ("carol@example.com", "editor"),
        ("bob@example.com", "viewer"),
    ]
    assert (await _accept(bob_client, first)).status_code == 404
    assert (await _accept(bob_client, second)).status_code == 200
    assert await _roles(client, world) == {"Ana": "owner", "Bob": "viewer"}
    assert (await _accept(bob_client, first)).status_code == 404
    # An invitation to another world is another matter.
    assert (await _accept(bob_client, elsewhere)).status_code == 200


async def test_accepting_withdraws_what_else_is_open_for_them(
    client, world, bob, database_engine
) -> None:
    """Bob opens the link that was sent to Dave."""
    bob_client, _ = bob
    other = (await client.post("/api/worlds", json={"name": "Other"})).json()
    await _invite(client, other)
    to_bob = await _invite(client, world, email="bob@example.com")
    to_dave = await _invite(client, world, email="dave@example.com")
    await _invite(client, world, email="carol@example.com")
    # Dave has two, as can be from before a new one replaced the last.
    older = await _invite(client, world, email="older@example.com")
    async with database_engine.begin() as conn:
        statement = text("UPDATE invitations SET email = 'dave@example.com' WHERE id = :i")
        await conn.execute(statement, {"i": older["id"]})
    assert (await _accept(bob_client, to_dave)).status_code == 200
    assert await _pending(client, world) == [("carol@example.com", "editor")]
    for invitation in (to_bob, older):
        assert (await _preview(bob_client, invitation)).status_code == 404
    assert await _pending(client, other) == [("bob@example.com", "editor")]


async def test_an_accepted_invitation_cannot_be_revoked(client, world, bob) -> None:
    """It's the record of which address the member came in with."""
    bob_client, _ = bob
    created = await _invite(client, world)
    assert (await _accept(bob_client, created)).status_code == 200
    url = f"/api/worlds/{world['id']}/invitations/{created['id']}"
    assert (await client.delete(url)).status_code == 404
    assert await _roles(client, world) == {"Ana": "owner", "Bob": "editor"}


# --- at the same time


async def test_two_invitations_for_one_address_at_once_leave_one(
    client, world, database_engine, monkeypatch
) -> None:
    """Both are answered, also the one that's replaced before its answer is sent."""
    commit = AsyncSession.commit
    both_committed = asyncio.Barrier(2)

    async def commit_and_wait(session: AsyncSession) -> None:
        await commit(session)
        async with asyncio.timeout(5):
            await both_committed.wait()

    async with rows_held(database_engine, HOLD_WORLD, w=world["id"]) as until_waiting:
        answers = [
            asyncio.create_task(_create(client, world, role=role)) for role in ("editor", "viewer")
        ]
        await until_waiting(2)
        monkeypatch.setattr(AsyncSession, "commit", commit_and_wait)
    responses = await asyncio.gather(*answers)
    monkeypatch.undo()
    assert [response.status_code for response in responses] == [201, 201]
    created = [response.json() for response in responses]
    [pending] = (await client.get(f"/api/worlds/{world['id']}/invitations")).json()
    works = {c["id"]: (await _preview(client, c)).status_code for c in created}
    assert works.pop(pending["id"]) == 200
    assert list(works.values()) == [404]


@pytest.mark.parametrize("first", ["accept", "other"])
@pytest.mark.parametrize("other", ["remove", "invite", "revoke"])
async def test_accepting_while_the_owner_changes_something(
    client, world, bob, grant_role, database_engine, first, other
) -> None:
    """Whoever comes first, Bob never ends up with an invitation still open, and
    never as a member after he was removed or his invitation was revoked."""
    bob_client, bob_user = bob
    created = await _invite(client, world)
    base = f"/api/worlds/{world['id']}"
    if other == "remove":
        await grant_role(world["id"], bob_user["id"], "viewer")
    # Revoking takes no turn: it waits for the row itself.
    hold = HOLD_WORLD
    if other == "revoke":
        hold = "SELECT id FROM invitations WHERE world_id = :w FOR UPDATE"
    send = {
        "accept": lambda: _accept(bob_client, created),
        "remove": lambda: client.delete(f"{base}/members/{bob_user['id']}"),
        "invite": lambda: _create(client, world, role="viewer"),
        "revoke": lambda: client.delete(f"{base}/invitations/{created['id']}"),
    }
    answers = {}
    async with rows_held(database_engine, hold, w=world["id"]) as until_waiting:
        for waiting, name in enumerate(
            ["accept", other] if first == "accept" else [other, "accept"]
        ):
            answers[name] = asyncio.create_task(send[name]())
            await until_waiting(waiting + 1)
    codes = {name: (await answer).status_code for name, answer in answers.items()}
    expected = {
        ("remove", "accept"): (409, 204),  # still a member then
        ("remove", "other"): (404, 204),
        ("invite", "accept"): (200, 409),
        ("invite", "other"): (404, 201),
        ("revoke", "accept"): (200, 404),
        ("revoke", "other"): (404, 204),
    }
    assert (codes["accept"], codes[other]) == expected[other, first]
    is_member = "Bob" in await _roles(client, world)
    assert is_member == (codes["accept"] == 200)
    # The old link is dead, and only a new one is open.
    assert (await _preview(client, created)).status_code == 404
    left = [("bob@example.com", "viewer")] if codes[other] == 201 else []
    assert await _pending(client, world) == left


async def test_accepting_while_the_world_is_deleted(client, world, bob, database_engine) -> None:
    bob_client, _ = bob
    created = await _invite(client, world)
    statement = "DELETE FROM worlds WHERE id = :w"
    async with rows_held(database_engine, statement, w=world["id"]) as until_waiting:
        answer = asyncio.create_task(_accept(bob_client, created))
        await until_waiting(1)
    assert (await answer).status_code == 404


async def test_only_the_current_owner_invites(client, world, bob, grant_role, database_engine):
    """Ana hands the world to Bob while her invitation waits its turn."""
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    statement = "UPDATE worlds SET owner_id = :b WHERE id = :w"
    async with rows_held(
        database_engine, statement, w=world["id"], b=bob_user["id"]
    ) as until_waiting:
        answer = asyncio.create_task(_create(client, world, email="carol@example.com"))
        await until_waiting(1)
    assert (await answer).status_code == 403
    async with database_engine.connect() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM invitations")) == 0


# --- how many emails one account can send


@asynccontextmanager
async def _with_email(monkeypatch, *, per_hour: int | None = None, host: str = "mail.example.com"):
    """Ana on a server that sends email, and the addresses it went to."""
    monkeypatch.setenv("SMTP_HOST", host)
    if per_hour is not None:
        monkeypatch.setenv("INVITATION_EMAILS_PER_HOUR", str(per_hour))
    get_settings.cache_clear()
    app = create_app()
    sent: list[str] = []

    async def record_send(settings, *, to: str, **kwargs) -> None:
        sent.append(to)

    app.dependency_overrides[get_email_sender] = lambda: record_send
    try:
        async with app_client(headers=CSRF_HEADER, app=app) as ana:
            assert (await ana.post("/api/auth/register", json=ANA_USER)).status_code == 201
            yield ana, (await ana.post("/api/worlds", json={"name": "Aria"})).json(), sent
    finally:
        get_settings.cache_clear()


async def test_twenty_invitation_emails_an_hour(monkeypatch, database_engine) -> None:
    async with _with_email(monkeypatch) as (ana, world, sent):
        addresses = [f"guest{i}@example.com" for i in range(20)]
        for address in addresses:
            await _invite(ana, world, email=address)
        # Another world doesn't help. Nor does it harm an older invitation.
        other = (await ana.post("/api/worlds", json={"name": "Other"})).json()
        for resp in (
            await _create(ana, other, email="guest20@example.com"),
            await _create(ana, world, email="guest0@example.com", role="viewer"),
        ):
            assert resp.status_code == 429
            assert resp.json() == {"detail": "Too many invitation emails — try again later"}
            assert resp.headers["retry-after"] == "180"  # when there's one more
        assert sent == addresses
        assert await _pending(ana, other) == []
        assert await _pending(ana, world) == [(address, "editor") for address in addresses]


async def test_the_limit_is_per_account_and_only_counts_emails(
    monkeypatch, database_engine
) -> None:
    async with _with_email(monkeypatch, per_hour=2) as (ana, world, sent):
        bob = httpx.AsyncClient(transport=ana._transport, base_url="http://test")
        bob.headers.update(CSRF_HEADER)
        async with bob:
            await bob.post("/api/auth/register", json=BOB_USER)
            for _ in range(3):  # no invitation, so no email
                assert (await _create(ana, world, email=ANA_USER["email"])).status_code == 409
            await _invite(ana, world, email="one@example.com")
            await _invite(ana, world, email="two@example.com")
            assert (await _create(ana, world, email="three@example.com")).status_code == 429
            bobs = (await bob.post("/api/worlds", json={"name": "Bob's"})).json()
            await _invite(bob, bobs, email="four@example.com")
    assert sent == ["one@example.com", "two@example.com", "four@example.com"]


@pytest.mark.parametrize(("host", "per_hour", "emails"), [("mail.example.com", 0, 3), ("", 1, 0)])
async def test_no_limit(monkeypatch, database_engine, host, per_hour, emails) -> None:
    """If it's switched off, or the server doesn't send email at all."""
    async with _with_email(monkeypatch, per_hour=per_hour, host=host) as (ana, world, sent):
        for i in range(3):
            await _invite(ana, world, email=f"guest{i}@example.com")
    assert len(sent) == emails
