import uuid
from typing import Annotated

import structlog
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy import select

from app.core.config import Settings, get_settings
from app.deps import CurrentUser, DbSession, WorldContext, require_world_access
from app.models import Invitation, User, World
from app.schemas.invitation import (
    InvitationAccepted,
    InvitationCreate,
    InvitationCreated,
    InvitationOut,
    InvitationPreview,
)
from app.services import invitations as svc
from app.services.email import EmailSender, get_email_sender

log = structlog.get_logger()

router = APIRouter(prefix="/worlds/{world_id}/invitations", tags=["invitations"])
# Token-holder endpoints: OUTSIDE the world-access seam by design —
# possession of a valid unexpired token is the authorization.
public_router = APIRouter(prefix="/invitations", tags=["invitations"])

Owner = Annotated[WorldContext, Depends(require_world_access("owner"))]
AppSettings = Annotated[Settings, Depends(get_settings)]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_invitation(
    payload: InvitationCreate,
    ctx: Owner,
    user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
    background: BackgroundTasks,
    send_email: Annotated[EmailSender, Depends(get_email_sender)],
) -> InvitationCreated:
    try:
        invitation, token = await svc.create_invitation(
            db,
            world=ctx.world,
            created_by=user,
            email=payload.email,
            role=payload.role,
            ttl_days=settings.invitation_ttl_days,
        )
    except svc.AlreadyMemberError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "That email already belongs to a member"
        ) from None
    join_url = f"{settings.app_base_url.rstrip('/')}/join/{token}"
    email_sent = settings.smtp_host is not None
    if email_sent:
        to = invitation.email
        world_name = ctx.world.name
        inviter_name = user.display_name

        async def send_safely() -> None:
            # Fire-and-forget: the invitation already succeeded; a broken
            # SMTP config must never bubble into the response path.
            try:
                await send_email(
                    settings,
                    to=to,
                    world_name=world_name,
                    inviter_name=inviter_name,
                    join_url=join_url,
                )
            except Exception:
                log.warning(
                    "invitation_email_failed", to=to, world=world_name, exc_info=True
                )

        background.add_task(send_safely)
    return InvitationCreated(
        id=invitation.id,
        email=invitation.email,
        role=invitation.role,
        expires_at=invitation.expires_at,
        created_at=invitation.created_at,
        token=token,
        join_url=join_url,
        email_sent=email_sent,
    )


@router.get("")
async def list_invitations(ctx: Owner, db: DbSession) -> list[InvitationOut]:
    rows = await db.scalars(
        select(Invitation)
        .where(
            Invitation.world_id == ctx.world.id,
            Invitation.accepted_at.is_(None),
        )
        .order_by(Invitation.created_at)
    )
    # Expired-but-unaccepted rows stay listed (the UI greys them out and
    # offers revoke); accepted ones are history, not "pending".
    return [InvitationOut.model_validate(i) for i in rows.all()]


@router.delete("/{invitation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_invitation(
    invitation_id: uuid.UUID, ctx: Owner, db: DbSession
) -> None:
    invitation = await db.scalar(
        select(Invitation).where(
            Invitation.id == invitation_id,
            Invitation.world_id == ctx.world.id,
        )
    )
    if invitation is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invitation not found")
    await db.delete(invitation)
    await db.commit()


@public_router.get("/{token}")
async def preview_invitation(token: str, db: DbSession) -> InvitationPreview:
    invitation = await svc.get_valid_invitation(db, token)
    if invitation is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invitation not found")
    world_name = await db.scalar(
        select(World.name).where(World.id == invitation.world_id)
    )
    inviter_name = await db.scalar(
        select(User.display_name).where(User.id == invitation.created_by)
    )
    return InvitationPreview(
        world_name=world_name or "",
        role=invitation.role,
        inviter_display_name=inviter_name or "",
        email_hint=svc.mask_email(invitation.email),
    )


@public_router.post("/{token}/accept")
async def accept_invitation_route(
    token: str, user: CurrentUser, db: DbSession
) -> InvitationAccepted:
    invitation = await svc.get_valid_invitation(db, token)
    if invitation is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invitation not found")
    # The email addressed DELIVERY; the token authorizes. Any authenticated
    # account may accept (documented self-hosted pragmatism).
    try:
        await svc.accept_invitation(db, invitation, user)
    except svc.AlreadyMemberError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "You are already a member of this world"
        ) from None
    return InvitationAccepted(world_id=invitation.world_id)
