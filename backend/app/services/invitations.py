import secrets
import uuid
from collections.abc import Collection
from datetime import UTC, datetime, timedelta

from sqlalchemy import ColumnElement, CompoundSelect, delete, select, update
from sqlalchemy.exc import IntegrityError, InvalidRequestError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.ratelimit import TokenBucketLimiter
from app.core.security import hash_session_token
from app.models import Invitation, User, World, WorldMember
from app.services import worlds  # as a module: it imports this one too


class AlreadyMemberError(Exception):
    pass


class TooManyEmailsError(Exception):
    pass


def mask_email(email: str) -> str:
    """A hint, not the address: 'frodo@shire.me' → 'f…@shire.me'."""
    local, _, domain = email.partition("@")
    return f"{local[:1]}…@{domain}"


def join_url(app_base_url: str, token: str) -> str:
    """See password_reset_url for the '#'."""
    return f"{app_base_url.rstrip('/')}/join#{token}"


async def _withdraw(
    db: AsyncSession, world_id: uuid.UUID, emails: Collection[str] | CompoundSelect
) -> None:
    await db.execute(
        delete(Invitation).where(
            Invitation.world_id == world_id,
            Invitation.accepted_at.is_(None),
            Invitation.email.in_(emails),
        )
    )


async def withdraw_from_member(db: AsyncSession, world_id: uuid.UUID, user_id: uuid.UUID) -> None:
    """Call when someone's role changes or they leave, or an open invitation
    could undo that: one to their address, or to an address whose invitation
    they accepted in this world. After lock_membership; the caller commits."""
    accepted = aliased(Invitation)
    await _withdraw(
        db,
        world_id,
        select(User.email)
        .where(User.id == user_id)
        .union(
            select(accepted.email).where(
                accepted.world_id == world_id, accepted.accepted_by == user_id
            )
        ),
    )


async def create_invitation(
    db: AsyncSession,
    *,
    world: World,
    created_by: User,
    email: str,
    role: str,
    ttl_days: int,
    email_limiter: TokenBucketLimiter | None,
) -> tuple[Invitation, str]:
    """Returns (row, RAW token). Only the sha256 is stored; the raw token is
    shown exactly once (session-token rule, app/core/security.py). It replaces
    an open invitation to the same address.

    Pass `email_limiter` if the invitation will be emailed."""
    email_n = email.strip().lower()
    await worlds.lock_membership(db, world)
    if world.owner_id != created_by.id:  # handed over a moment ago
        raise worlds.NotTheOwnerError
    already = await db.scalar(
        select(WorldMember)
        .join(User, User.id == WorldMember.user_id)
        .where(WorldMember.world_id == world.id, User.email == email_n)
    )
    if already is not None:
        raise AlreadyMemberError
    if email_limiter is not None and not email_limiter.allow(str(created_by.id)):
        raise TooManyEmailsError
    await _withdraw(db, world.id, [email_n])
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
    # No db.refresh: the lock is gone, so the row may be too, and the INSERT
    # has already returned created_at.
    return invitation, token


def _is_valid(token: str) -> tuple[ColumnElement[bool], ...]:
    """Valid = hash match, unexpired, unaccepted. Revoked rows are deleted,
    so all invalid states are indistinguishable (None → 404, no oracle)."""
    return (
        Invitation.token_hash == hash_session_token(token),
        Invitation.expires_at > datetime.now(UTC),
        Invitation.accepted_at.is_(None),
    )


async def get_valid_invitation(db: AsyncSession, token: str) -> Invitation | None:
    return await db.scalar(select(Invitation).where(*_is_valid(token)))


async def accept_invitation(db: AsyncSession, token: str, user: User) -> uuid.UUID | None:
    """Returns the id of the world they're in now, or None if the token isn't
    valid. Membership + acceptance mark in ONE commit; the members-PK violation
    (already a member) rolls back BOTH, keeping the invitation usable."""
    world = await db.scalar(
        select(World).join(Invitation, Invitation.world_id == World.id).where(*_is_valid(token))
    )
    if world is None:
        return None
    try:
        await worlds.lock_membership(db, world)
    except InvalidRequestError:  # the world was deleted a moment ago
        return None
    try:
        # UPDATE ... RETURNING, so that a link can't be used twice at once. It
        # may also have been withdrawn while this waited its turn.
        claim = await db.execute(
            update(Invitation)
            .where(*_is_valid(token))
            .values(accepted_by=user.id, accepted_at=datetime.now(UTC))
            .returning(Invitation.email, Invitation.role)
        )
        claimed = claim.one_or_none()
        if claimed is None:
            return None
        db.add(WorldMember(world_id=world.id, user_id=user.id, role=claimed.role))
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise AlreadyMemberError from None
    await _withdraw(db, world.id, [claimed.email, user.email])
    await db.commit()
    return world.id
