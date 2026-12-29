import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal

from sqlalchemy import delete, func, select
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
from app.models import PasswordReset, ServerSettings, User, UserSession, World

SignUp = Literal["open", "invited", "off"]

PASSWORD_RESET_TTL = timedelta(hours=1)

# How often one account can be sent a reset link, so that nobody can fill
# someone else's inbox with them.
PASSWORD_RESET_INTERVAL = timedelta(minutes=2)


class EmailAlreadyRegisteredError(Exception):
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


async def register_user(db: AsyncSession, *, email: str, password: str, display_name: str) -> User:
    is_first_user = (await db.scalar(select(func.count()).select_from(User))) == 0
    user = User(
        email=_normalize_email(email),
        password_hash=hash_password(password),
        display_name=display_name,
        is_admin=is_first_user,
    )
    db.add(user)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise EmailAlreadyRegisteredError from exc
    await db.refresh(user)
    return user


async def authenticate(db: AsyncSession, *, email: str, password: str) -> User | None:
    user = await db.scalar(select(User).where(User.email == _normalize_email(email)))
    if user is None or user.password_hash is None:
        dummy_password_verify()
        return None
    if not verify_password(password, user.password_hash):
        return None
    return user


async def create_session(db: AsyncSession, user: User, *, ttl_days: int) -> str:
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
    """And unused password reset links. Both stopped working when they
    expired; this only clears them out."""
    now = datetime.now(UTC)
    result = await db.execute(delete(UserSession).where(UserSession.expires_at <= now))
    await db.execute(delete(PasswordReset).where(PasswordReset.expires_at <= now))
    await db.commit()
    return result.rowcount


async def set_password(
    db: AsyncSession, user: User, password: str, *, keep_session: str | None = None
) -> None:
    """Signs the user out everywhere, except the session with the token given
    as `keep_session`, and voids any reset links still out there."""
    user.password_hash = hash_password(password)
    sessions = delete(UserSession).where(UserSession.user_id == user.id)
    if keep_session is not None:
        sessions = sessions.where(UserSession.token_hash != hash_session_token(keep_session))
    await db.execute(sessions)
    await db.execute(delete(PasswordReset).where(PasswordReset.user_id == user.id))
    await db.commit()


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
    # DELETE ... RETURNING, so that a link can't be used twice at once.
    user_id = await db.scalar(
        delete(PasswordReset)
        .where(
            PasswordReset.token_hash == hash_session_token(token),
            PasswordReset.expires_at > datetime.now(UTC),
        )
        .returning(PasswordReset.user_id)
    )
    if user_id is None:
        return False
    user = await db.get_one(User, user_id)
    await set_password(db, user, password)
    return True


async def is_another_admin(db: AsyncSession, user_id: uuid.UUID) -> bool:
    """Call before `user_id` stops being an admin. The locks make two admins
    who remove each other take turns, so that one of them stays."""
    admins = await db.scalars(
        select(User.id).where(User.is_admin).order_by(User.id).with_for_update()
    )
    return any(admin_id != user_id for admin_id in admins.all())


async def delete_user(db: AsyncSession, user: User) -> None:
    """What they added to other people's worlds stays. Their own worlds are
    not deleted along: other members may have put work into them. The only
    admin can't go either, unless there's nobody else here."""
    if (
        user.is_admin
        and not await is_another_admin(db, user.id)
        and await db.scalar(select(User.id).where(User.id != user.id).limit(1))
    ):
        raise OnlyAdminError
    if await db.scalar(select(World.id).where(World.owner_id == user.id).limit(1)):
        raise OwnsWorldsError
    try:
        await db.execute(delete(User).where(User.id == user.id))
        await db.commit()
    except IntegrityError as exc:  # a world created in between
        await db.rollback()
        raise OwnsWorldsError from exc


async def get_session_user(db: AsyncSession, token: str) -> User | None:
    return await db.scalar(
        select(User)
        .join(UserSession, UserSession.user_id == User.id)
        .where(
            UserSession.token_hash == hash_session_token(token),
            UserSession.expires_at > datetime.now(UTC),
        )
    )
