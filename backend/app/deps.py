import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, HTTPException, Request, params, status
from fastapi.routing import APIRoute
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.bodylimit import allow_file
from app.core.config import get_settings
from app.db.session import get_db
from app.models import User, World, WorldMember
from app.services import auth as auth_service

SESSION_COOKIE = "loreweave_session"

# Closed when the handler returns, not after the response is sent: a slow
# download must not hold a connection.
DbSession = Annotated[AsyncSession, Depends(get_db, scope="function")]


async def get_current_user(request: Request, db: DbSession) -> User:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        user = await auth_service.get_session_user(db, token)
        if user is not None:
            return user
    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")


CurrentUser = Annotated[User, Depends(get_current_user)]


async def get_current_admin(user: CurrentUser) -> User:
    if not user.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only admins can do this")
    return user


CurrentAdmin = Annotated[User, Depends(get_current_admin)]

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
                # For who checks again after a wait (check_still_editor and
                # lock_calendars): not the World this session has already.
                .execution_options(populate_existing=True)
            )
        ).first()
        if row is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "World not found")
        world, role = row
        if _ROLE_ORDER[role] < _ROLE_ORDER[min_role]:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient role")
        return WorldContext(world=world, role=role)

    return dependency


async def check_still_editor(world_id: uuid.UUID, user: User, db: AsyncSession) -> WorldContext:
    """The editor check again, for an upload that has waited its turn: the world
    may be gone by now, or the uploader's access to it. Returns both as they are
    in the database."""
    return await require_world_access("editor")(world_id, user, db)


def upload_route(max_bytes_setting: str) -> type[APIRoute]:
    """Route class for routers that take file uploads, given the name of the
    setting that caps their files. Outside a world, being signed in is enough.

    FastAPI parses a form, file and all, BEFORE it runs dependencies, so
    `ctx: Editor` on its own only turns a stranger away after their upload is
    on disk. This makes the same checks first, on routes that take a form.
    They run again as dependencies, which is what hands the route its context."""
    check_access = require_world_access("editor")

    class UploadRoute(APIRoute):
        def get_route_handler(self) -> Callable:
            handle = super().get_route_handler()
            if not (self.body_field and isinstance(self.body_field.field_info, params.Form)):
                return handle

            async def check_then_handle(request: Request):
                # Its own short session: none is held while the file arrives.
                async with request.app.state.sessionmaker() as db:
                    user = await get_current_user(request, db)
                    if "world_id" in request.path_params:
                        try:
                            world_id = uuid.UUID(request.path_params["world_id"])
                        except ValueError:
                            pass  # let the route report it as its usual 422
                        else:
                            await check_access(world_id, user, db)
                allow_file(request.scope, getattr(get_settings(), max_bytes_setting))
                return await handle(request)

            return check_then_handle

    return UploadRoute
