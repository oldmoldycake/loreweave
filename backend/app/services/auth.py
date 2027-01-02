import uuid
from collections.abc import Collection
from datetime import UTC, datetime, timedelta
from typing import Literal

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.security import (
    dummy_password_verify,
    generate_session_token,
    hash_password,
    hash_session_token,
    verify_password,
)
from app.models import (
    EmailChange,
    Identity,
    PasswordReset,
    ServerSettings,
    User,
    UserSession,
    World,
    WorldMember,
)

SignUp = Literal["open", "invited", "off"]
EmailChangeMode = Literal["by_link", "at_once", "off"]

PASSWORD_RESET_TTL = timedelta(hours=1)
EMAIL_CHANGE_TTL = timedelta(days=1)

# How often one account can be sent a reset link, so that nobody can fill
# someone else's inbox with them.
PASSWORD_RESET_INTERVAL = timedelta(minutes=2)


class EmailAlreadyRegisteredError(Exception):
    pass


class WrongPasswordError(Exception):
    pass


class PasswordChangedError(WrongPasswordError):
    """It was right when it was checked, but the account has another password
    by now, or none, or is gone."""


class SessionEndedError(Exception):
    pass


class OwnsWorldsError(Exception):
    pass


class OnlyAdminError(Exception):
    pass


def _normalize_email(email: str) -> str:
    return email.strip().lower()


async def sign_up(db: AsyncSession, settings: Settings) -> SignUp:
    if not (settings.password_auth_enabled and settings.registration_enabled):
        return "off"
    server = await db.get(ServerSettings, 1)
    if server is None or server.open_signup:
        return "open"
    # On an empty server there's nobody to invite the first person.
    return "open" if await db.scalar(select(User.id).limit(1)) is None else "invited"


def email_change_mode(settings: Settings) -> EmailChangeMode:
    """How an account that has a password gets a new address."""
    if not settings.password_auth_enabled:
        return "off"
    if settings.smtp_host is not None:
        return "by_link"
    # A first SSO sign-in leads to the account with that address (see oidc.py).
    # So nobody may claim an unproven one here, unless signing up lets them too.
    if settings.oidc_enabled and not settings.registration_enabled:
        return "off"
    return "at_once"


async def register_user(db: AsyncSession, *, email: str, password: str, display_name: str) -> User:
    await db.commit()  # hashing may take long: hold no database connection meanwhile
    password_hash = await hash_password(password)
    is_first_user = (await db.scalar(select(func.count()).select_from(User))) == 0
    user = User(
        email=_normalize_email(email),
        password_hash=password_hash,
        display_name=display_name,
        is_admin=is_first_user,
    )
    db.add(user)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise EmailAlreadyRegisteredError from exc
    return user


async def authenticate(db: AsyncSession, *, email: str, password: str) -> User | None:
    """The user as they were when the password was checked: pass their
    `password_hash` on to create_session."""
    user = await db.scalar(select(User).where(User.email == _normalize_email(email)))
    await db.commit()  # as in register_user
    if user is None or user.password_hash is None:
        await dummy_password_verify()
        return None
    if not await verify_password(password, user.password_hash):
        return None
    return user


async def check_password(db: AsyncSession, user: User, password: str) -> None:
    """For a signed-in user who has one. Ends the transaction, so what follows
    takes `user.password_hash` along to see whether it still holds."""
    await db.commit()  # as in register_user
    if not await verify_password(password, user.password_hash):
        raise WrongPasswordError


async def create_session(
    db: AsyncSession, user: User, *, ttl_days: int, verified_hash: str | None = None
) -> str:
    """`verified_hash` is what the password was checked against, and None for an
    SSO sign-in, which doesn't depend on one."""
    if verified_hash is not None:
        await lock_verified(db, user, verified_hash, shared=True)
    token = generate_session_token()
    db.add(
        UserSession(
            token_hash=hash_session_token(token),
            user_id=user.id,
            expires_at=datetime.now(UTC) + timedelta(days=ttl_days),
        )
    )
    await db.commit()
    return token


async def revoke_session(db: AsyncSession, token: str) -> None:
    await db.execute(delete(UserSession).where(UserSession.token_hash == hash_session_token(token)))
    await db.commit()


async def delete_expired_sessions(db: AsyncSession) -> int:
    """And unused links to reset a password or confirm an address. They all
    stopped working when they expired; this only clears them out."""
    now = datetime.now(UTC)
    result = await db.execute(delete(UserSession).where(UserSession.expires_at <= now))
    await db.execute(delete(PasswordReset).where(PasswordReset.expires_at <= now))
    await db.execute(delete(EmailChange).where(EmailChange.expires_at <= now))
    await db.commit()
    return result.rowcount


async def _lock_user(db: AsyncSession, user_id: uuid.UUID, *, shared: bool = False) -> User | None:
    """Call before changing a session or link of the account's. An SSO sign-in
    that takes the account over (see drop_all_access) locks the user and then
    those, so the other order would deadlock (worlds.lock_world has all of it).
    Returns the user as they are in the database, None if the account is gone."""
    return await db.get(User, user_id, with_for_update={"read": shared}, populate_existing=True)


async def lock_verified(
    db: AsyncSession, user: User, verified_hash: str | None, *, shared: bool = False
) -> None:
    """Call between checking a password and doing what it was asked for. Until
    the transaction ends, the account keeps the password it was checked against
    (None: has none). `shared` is for who only reads the account."""
    locked = await _lock_user(db, user.id, shared=shared)
    if locked is None or locked.password_hash != verified_hash:
        raise PasswordChangedError


async def drop_all_access(db: AsyncSession, user: User) -> None:
    """Ends every way into the account: its password, sessions, links and SSO
    identities. Lock the user first; the caller commits."""
    user.password_hash = None
    for model in (UserSession, PasswordReset, EmailChange, Identity):
        await db.execute(delete(model).where(model.user_id == user.id))


async def set_password(
    db: AsyncSession, user: User, password_hash: str, *, keep_session: str | None = None
) -> None:
    """Signs the user out everywhere, except the session with the token given
    as `keep_session`, and voids any reset links still out there. Lock the user
    first, but hash the password before that, or others wait for both."""
    user.password_hash = password_hash
    sessions = delete(UserSession).where(UserSession.user_id == user.id)
    if keep_session is not None:
        sessions = sessions.where(UserSession.token_hash != hash_session_token(keep_session))
    await db.execute(sessions)
    await db.execute(delete(PasswordReset).where(PasswordReset.user_id == user.id))
    await db.commit()


async def change_password(
    db: AsyncSession, user: User, password: str, *, verified_hash: str, keep_session: str | None
) -> None:
    """Right after check_password, which has ended the transaction."""
    password_hash = await hash_password(password)
    await lock_verified(db, user, verified_hash)
    await set_password(db, user, password_hash, keep_session=keep_session)


async def find_user_to_email_reset(db: AsyncSession, email: str) -> User | None:
    """None too for an account that only signs in through SSO (a reset would
    quietly give it a password) and for one that was just sent a link."""
    user = await db.scalar(select(User).where(User.email == _normalize_email(email)))
    if user is None or user.password_hash is None:
        return None
    recent = await db.scalar(
        select(PasswordReset.id).where(
            PasswordReset.user_id == user.id,
            PasswordReset.created_at > func.now() - PASSWORD_RESET_INTERVAL,
        )
    )
    return user if recent is None else None


async def create_password_reset(db: AsyncSession, user: User) -> str:
    """Returns the raw token, which is not stored (see UserSession)."""
    token = generate_session_token()
    db.add(
        PasswordReset(
            token_hash=hash_session_token(token),
            user_id=user.id,
            expires_at=datetime.now(UTC) + PASSWORD_RESET_TTL,
        )
    )
    await db.commit()
    return token


def password_reset_url(app_base_url: str, token: str) -> str:
    """The token follows a '#', so it's never sent to a server and can't end
    up in the logs of ours or of a proxy."""
    return f"{app_base_url.rstrip('/')}/reset-password#{token}"


async def reset_password(db: AsyncSession, token: str, password: str) -> bool:
    link = (
        PasswordReset.token_hash == hash_session_token(token),
        PasswordReset.expires_at > datetime.now(UTC),
    )
    user_id = await db.scalar(select(PasswordReset.user_id).where(*link))
    if user_id is None:
        return False
    await db.commit()  # as in register_user
    password_hash = await hash_password(password)
    await _lock_user(db, user_id)
    # DELETE ... RETURNING, so that a link can't be used twice at once.
    if await db.scalar(delete(PasswordReset).where(*link).returning(PasswordReset.id)) is None:
        return False
    user = await db.get_one(User, user_id)
    await set_password(db, user, password_hash)
    return True


async def set_display_name(db: AsyncSession, user: User, display_name: str) -> None:
    user.display_name = display_name
    await db.commit()
    await db.refresh(user)


async def is_email_taken(db: AsyncSession, email: str) -> bool:
    found = await db.scalar(select(User.id).where(User.email == _normalize_email(email)))
    return found is not None


async def set_email(db: AsyncSession, user: User, email: str) -> None:
    """Voids any reset links still out there: they went to the old address."""
    try:
        user.email = _normalize_email(email)
        await db.execute(delete(PasswordReset).where(PasswordReset.user_id == user.id))
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise EmailAlreadyRegisteredError from exc


async def create_email_change(db: AsyncSession, user: User, email: str) -> str:
    """Returns the raw token, which is not stored (see UserSession)."""
    token = generate_session_token()
    values = {
        "token_hash": hash_session_token(token),
        "email": _normalize_email(email),
        "expires_at": datetime.now(UTC) + EMAIL_CHANGE_TTL,
    }
    await db.execute(
        insert(EmailChange)
        .values(user_id=user.id, **values)
        .on_conflict_do_update(index_elements=[EmailChange.user_id], set_=values)
    )
    await db.commit()
    return token


def email_change_url(app_base_url: str, token: str) -> str:
    """See password_reset_url for the '#'."""
    return f"{app_base_url.rstrip('/')}/confirm-email#{token}"


async def confirm_email_change(db: AsyncSession, user: User, token: str) -> bool:
    """Only for the account that asked. If the address was mistyped, the link
    went to a stranger, who could reset the password once it's confirmed."""
    await _lock_user(db, user.id)
    email = await db.scalar(
        delete(EmailChange)
        .where(
            EmailChange.token_hash == hash_session_token(token),
            EmailChange.user_id == user.id,
            EmailChange.expires_at > datetime.now(UTC),
        )
        .returning(EmailChange.email)
    )
    if email is None:
        return False
    await set_email(db, user, email)
    return True


async def lock_worlds_of(db: AsyncSession, user_id: uuid.UUID) -> list[World]:
    """Like lock_membership, for all the worlds they own or are a member of.
    Call it first when deleting the account: worlds.lock_world has the order."""
    joined = select(WorldMember.world_id).where(WorldMember.user_id == user_id)
    worlds = await db.scalars(
        select(World)
        .where((World.owner_id == user_id) | World.id.in_(joined))
        .order_by(World.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return list(worlds.all())


async def is_only_admin(db: AsyncSession, user_id: uuid.UUID) -> bool:
    """Call before `user_id` stops being an admin or is deleted. It locks the
    admins and the account, so that two admins who remove each other take turns
    and one of them stays. worlds.lock_world has the order."""
    rows = await db.execute(
        select(User.id, User.is_admin)
        .where(User.is_admin | (User.id == user_id))
        .order_by(User.id)
        .with_for_update()
    )
    return [row.id for row in rows if row.is_admin] == [user_id]


async def delete_user(
    db: AsyncSession, user: User, *, worlds: Collection[World], only_admin: bool
) -> None:
    """What they added to other people's worlds stays. Their own worlds are
    not deleted along: other members may have put work into them. The only
    admin can't go either, unless there's nobody else here.

    Takes what lock_worlds_of and is_only_admin returned, called in that order."""
    # Here, as invitations imports worlds, which leads back to this module.
    from app.services.invitations import withdraw_from_member

    if only_admin and await db.scalar(select(User.id).where(User.id != user.id).limit(1)):
        raise OnlyAdminError
    if await db.scalar(select(World.id).where(World.owner_id == user.id).limit(1)):
        raise OwnsWorldsError
    for world in worlds:  # deleting the user clears which ones they accepted
        await withdraw_from_member(db, world.id, user.id)
    try:
        await db.execute(delete(User).where(User.id == user.id))
        await db.commit()
    except IntegrityError as exc:  # a world created in between
        await db.rollback()
        raise OwnsWorldsError from exc


async def delete_own_account(
    db: AsyncSession, user: User, *, verified_hash: str | None, session_token: str
) -> None:
    """`verified_hash` is None for an account without a password. Only the
    session then says that it's theirs, so it has to last until here."""
    worlds = await lock_worlds_of(db, user.id)
    only_admin = await is_only_admin(db, user.id)
    await lock_verified(db, user, verified_hash)
    if await get_session_user(db, session_token) is None:
        raise SessionEndedError
    await delete_user(db, user, worlds=worlds, only_admin=only_admin)


async def get_session_user(db: AsyncSession, token: str) -> User | None:
    return await db.scalar(
        select(User)
        .join(UserSession, UserSession.user_id == User.id)
        .where(
            UserSession.token_hash == hash_session_token(token),
            UserSession.expires_at > datetime.now(UTC),
        )
    )
