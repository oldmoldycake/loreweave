import uuid
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models import User, World, WorldMember
from app.services import auth as auth_service

SESSION_COOKIE = "loreweave_session"

DbSession = Annotated[AsyncSession, Depends(get_db)]


async def get_current_user(request: Request, db: DbSession) -> User:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        user = await auth_service.get_session_user(db, token)
        if user is not None:
            return user
    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")


CurrentUser = Annotated[User, Depends(get_current_user)]

_ROLE_ORDER = {"viewer": 0, "editor": 1, "owner": 2}


@dataclass
class WorldContext:
    world: World
    role: str


def require_world_access(min_role: str = "viewer"):
    """Authorization seam for every world-scoped endpoint.

    Resolves the caller's membership in the world named by the `world_id`
    path parameter. Non-members get 404 (a world's existence is itself
    private); members below `min_role` get 403.
    """

    async def dependency(world_id: uuid.UUID, user: CurrentUser, db: DbSession) -> WorldContext:
        row = (
            await db.execute(
                select(World, WorldMember.role)
                .join(WorldMember, WorldMember.world_id == World.id)
                .where(World.id == world_id, WorldMember.user_id == user.id)
            )
        ).first()
        if row is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "World not found")
        world, role = row
        if _ROLE_ORDER[role] < _ROLE_ORDER[min_role]:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient role")
        return WorldContext(world=world, role=role)

    return dependency
