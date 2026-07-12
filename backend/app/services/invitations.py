import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_session_token
from app.models import Invitation, User, World, WorldMember


class AlreadyMemberError(Exception):
    pass


def mask_email(email: str) -> str:
    """A hint, not the address: 'frodo@shire.me' → 'f…@shire.me'."""
    local, _, domain = email.partition("@")
    return f"{local[:1]}…@{domain}"


async def create_invitation(
    db: AsyncSession,
    *,
    world: World,
    created_by: User,
    email: str,
    role: str,
    ttl_days: int,
) -> tuple[Invitation, str]:
    """Returns (row, RAW token). Only the sha256 is stored; the raw token is
    shown exactly once (session-token rule, app/core/security.py)."""
    email_n = email.strip().lower()
    already = await db.scalar(
        select(WorldMember)
        .join(User, User.id == WorldMember.user_id)
        .where(WorldMember.world_id == world.id, User.email == email_n)
    )
    if already is not None:
        raise AlreadyMemberError
    token = secrets.token_urlsafe(32)
    invitation = Invitation(
        world_id=world.id,
        email=email_n,
        role=role,
        token_hash=hash_session_token(token),
        expires_at=datetime.now(UTC) + timedelta(days=ttl_days),
        created_by=created_by.id,
    )
    db.add(invitation)
    await db.commit()
    await db.refresh(invitation)
    return invitation, token


async def get_valid_invitation(db: AsyncSession, token: str) -> Invitation | None:
    """Valid = hash match, unexpired, unaccepted. Revoked rows are deleted,
    so all invalid states are indistinguishable (None → 404, no oracle)."""
    return await db.scalar(
        select(Invitation).where(
            Invitation.token_hash == hash_session_token(token),
            Invitation.expires_at > datetime.now(UTC),
            Invitation.accepted_at.is_(None),
        )
    )


async def accept_invitation(
    db: AsyncSession, invitation: Invitation, user: User
) -> None:
    """Membership + acceptance mark in ONE commit; the members-PK violation
    (already a member) rolls back BOTH, keeping the invitation usable."""
    db.add(
        WorldMember(
            world_id=invitation.world_id, user_id=user.id, role=invitation.role
        )
    )
    invitation.accepted_by = user.id
    invitation.accepted_at = datetime.now(UTC)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise AlreadyMemberError from None
