import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import case, select

from app.deps import CurrentUser, DbSession, WorldContext, require_world_access
from app.models import User, WorldMember
from app.schemas.member import MemberOut, MemberRoleUpdate
from app.services.invitations import withdraw_from_member
from app.services.worlds import lock_membership

router = APIRouter(prefix="/worlds/{world_id}/members", tags=["members"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]
Owner = Annotated[WorldContext, Depends(require_world_access("owner"))]


def _member_out(member: WorldMember, user: User) -> MemberOut:
    return MemberOut(
        user_id=user.id,
        email=user.email,
        display_name=user.display_name,
        role=member.role,
        joined_at=member.created_at,
    )


async def _member_pair(
    db: DbSession, world_id: uuid.UUID, user_id: uuid.UUID
) -> tuple[WorldMember, User] | None:
    row = (
        await db.execute(
            select(WorldMember, User)
            .join(User, User.id == WorldMember.user_id)
            .where(
                WorldMember.world_id == world_id,
                WorldMember.user_id == user_id,
            )
        )
    ).first()
    return None if row is None else (row[0], row[1])


@router.get("")
async def list_members(ctx: Viewer, db: DbSession) -> list[MemberOut]:
    rows = await db.execute(
        select(WorldMember, User)
        .join(User, User.id == WorldMember.user_id)
        .where(WorldMember.world_id == ctx.world.id)
        .order_by(case((WorldMember.role == "owner", 0), else_=1), WorldMember.created_at)
    )
    return [_member_out(member, user) for member, user in rows.all()]


@router.patch("/{user_id}")
async def update_member_role(
    user_id: uuid.UUID, payload: MemberRoleUpdate, ctx: Owner, db: DbSession
) -> MemberOut:
    await lock_membership(db, ctx.world)
    pair = await _member_pair(db, ctx.world.id, user_id)
    if pair is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Member not found")
    member, user = pair
    if member.user_id == ctx.world.owner_id:
        raise HTTPException(status.HTTP_409_CONFLICT, "The owner's role cannot be changed")
    if member.role == "editor" and payload.role == "viewer":
        await withdraw_from_member(db, ctx.world.id, user_id)
    member.role = payload.role
    await db.commit()
    return _member_out(member, user)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(user_id: uuid.UUID, ctx: Viewer, user: CurrentUser, db: DbSession) -> None:
    # Owners remove anyone; ANY member (viewer included) may remove
    # THEMSELVES — that's "leave world".
    if ctx.role != "owner" and user.id != user_id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient role")
    await lock_membership(db, ctx.world)
    pair = await _member_pair(db, ctx.world.id, user_id)
    if pair is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Member not found")
    member, _ = pair
    if member.user_id == ctx.world.owner_id:
        raise HTTPException(status.HTTP_409_CONFLICT, "The owner cannot leave their own world")
    await db.delete(member)
    await withdraw_from_member(db, ctx.world.id, user_id)
    await db.commit()
