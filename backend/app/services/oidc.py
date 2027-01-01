"""OIDC account resolution + the Authlib client singleton.

Resolution order (locked): identity (issuer, sub) → verified-email attach →
create (password_hash NULL). Attaching ends every earlier way into the account:
the provider has shown who owns the address, while a password or session only
shows that someone typed it. Unverified-email collisions are REFUSED — no
silent account takeover via a spoofable claim."""

from authlib.integrations.starlette_client import OAuth
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.models import Identity, User
from app.services.auth import drop_all_access


class OidcAccountError(Exception):
    """User-facing 403 message: refuse to trust an unverified claim."""


class OidcIdentityRaceError(Exception):
    """A concurrent request already committed the same outcome (duplicate
    (issuer, subject) or duplicate verified email). Retry-safe: maps to 409,
    not 403 — there is no untrusted claim in play, just a race."""


def email_verified_claim(value: object) -> bool:
    """STRICT predicate over the raw `email_verified` claim.

    Some real-world IdPs emit this claim as a string, and `bool("false")` is
    True — which would silently flip an unverified email to verified and
    reopen the account-takeover hole this module exists to refuse. Only
    boolean True and the case-insensitive string "true" count as verified;
    everything else (False, "false", None/missing, 1, "1", ...) does not.
    """
    if value is True:
        return True
    return isinstance(value, str) and value.strip().lower() == "true"


_oauth: OAuth | None = None


def get_oidc_client(settings: Settings):
    """Module singleton: settings are process-stable, and Authlib caches the
    issuer metadata on the registered app."""
    global _oauth
    if _oauth is None:
        oauth = OAuth()
        oauth.register(
            name="oidc",
            client_id=settings.oidc_client_id,
            client_secret=settings.oidc_client_secret,
            server_metadata_url=(
                f"{settings.oidc_issuer.rstrip('/')}/.well-known/openid-configuration"
            ),
            client_kwargs={"scope": "openid email profile"},
        )
        _oauth = oauth
    return _oauth.oidc


async def _linked_user(db: AsyncSession, issuer: str, subject: str) -> User | None:
    """The user and then the identity stay locked until the transaction ends,
    with the new session. So an identity that is just being removed can't get
    one: this waits, and then no longer finds it."""
    return await db.scalar(
        select(User)
        .join(Identity, Identity.user_id == User.id)
        .where(Identity.issuer == issuer, Identity.subject == subject)
        .with_for_update(read=True, key_share=True)
    )


async def resolve_oidc_user(
    db: AsyncSession,
    *,
    issuer: str,
    subject: str,
    email: str | None,
    email_verified: bool,
    display_name: str,
) -> User:
    """Leaves the transaction open, for the caller to commit together with the
    session (create_session does). Its locks keep another sign-in from removing
    the identity in between."""
    user = await _linked_user(db, issuer, subject)
    if user is not None:
        return user
    # An identity removed during the wait leaves its user locked. Let go, or
    # two such sign-ins deadlock when they lock that row again below.
    await db.commit()

    email_n = email.strip().lower() if email else ""
    if not email_n:
        raise OidcAccountError("The identity provider returned no email address")
    try:
        if email_verified:
            # Locked and read afresh: if the address changes while this waits,
            # the account is no longer found by it.
            user = await db.scalar(
                select(User)
                .where(User.email == email_n)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if user is not None:
                # Asked again: the same first sign-in may have run while this
                # one waited, and then there is nothing left to take over.
                linked = await _linked_user(db, issuer, subject)
                if linked is not None:
                    return linked
                await drop_all_access(db, user)
        if user is None:
            is_first = (await db.scalar(select(func.count()).select_from(User))) == 0
            user = User(
                email=email_n,
                password_hash=None,  # SSO-only account
                display_name=display_name.strip() or email_n.split("@", 1)[0],
                is_admin=is_first,  # parity with register_user
            )
            db.add(user)
            await db.flush()
        db.add(Identity(user_id=user.id, issuer=issuer, subject=subject))
        await db.flush()
    except IntegrityError:
        await db.rollback()
        if not email_verified:
            # An unverified claim collided with an existing account: refuse
            # outright, this may be a spoofed email — no silent takeover.
            raise OidcAccountError(
                "An account with this email already exists but the provider"
                " did not verify the address; log in another way"
            ) from None
        # Verified claim + unique-constraint violation means a concurrent
        # request already committed the same (issuer, subject) or email —
        # not a security concern, just a race. Safe to retry.
        raise OidcIdentityRaceError(
            "This sign-in was already completed by a concurrent request"
        ) from None
    await db.refresh(user)
    return user
