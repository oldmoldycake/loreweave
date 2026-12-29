from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import (
    dummy_password_verify,
    generate_session_token,
    hash_password,
    hash_session_token,
    verify_password,
)
from app.models import User, UserSession


class EmailAlreadyRegisteredError(Exception):
    pass


def _normalize_email(email: str) -> str:
    return email.strip().lower()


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
    """They stopped working when they expired; this only clears them out."""
    result = await db.execute(
        delete(UserSession).where(UserSession.expires_at <= datetime.now(UTC))
    )
    await db.commit()
    return result.rowcount


async def get_session_user(db: AsyncSession, token: str) -> User | None:
    return await db.scalar(
        select(User)
        .join(UserSession, UserSession.user_id == User.id)
        .where(
            UserSession.token_hash == hash_session_token(token),
            UserSession.expires_at > datetime.now(UTC),
        )
    )
