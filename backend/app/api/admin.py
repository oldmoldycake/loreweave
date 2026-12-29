import uuid
from typing import Annotated

import structlog
from fastapi import APIRouter, Depends, HTTPException, status

from app.core.config import Settings, get_settings
from app.deps import CurrentAdmin, DbSession, get_current_admin
from app.models import User
from app.schemas.admin import AdminUserOut, AdminUserUpdate, ResetLinkOut, ServerSettingsUpdate
from app.services import admin as admin_service
from app.services import auth as auth_service

log = structlog.get_logger()

router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(get_current_admin)])

AppSettings = Annotated[Settings, Depends(get_settings)]


async def _target(user_id: uuid.UUID, db: DbSession) -> User:
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Account not found")
    return user


TargetUser = Annotated[User, Depends(_target)]


@router.get("/users")
async def list_users(db: DbSession) -> list[AdminUserOut]:
    return [
        AdminUserOut(
            id=user.id,
            email=user.email,
            display_name=user.display_name,
            is_admin=user.is_admin,
            has_password=user.has_password,
            owned_world_count=owned,
            created_at=user.created_at,
        )
        for user, owned in await admin_service.list_users(db)
    ]


@router.patch("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def update_user(
    payload: AdminUserUpdate, user: TargetUser, admin: CurrentAdmin, db: DbSession
) -> None:
    try:
        await admin_service.set_admin(db, user, payload.is_admin)
    except auth_service.OnlyAdminError:
        raise HTTPException(status.HTTP_409_CONFLICT, "They are the only admin") from None
    log.info("admin_changed", by=str(admin.id), user_id=str(user.id), is_admin=payload.is_admin)


@router.post("/users/{user_id}/reset-link")
async def create_reset_link(
    user: TargetUser, admin: CurrentAdmin, db: DbSession, settings: AppSettings
) -> ResetLinkOut:
    if not settings.password_auth_enabled:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Password auth is disabled")
    token = await auth_service.create_password_reset(db, user)
    log.info("admin_made_reset_link", by=str(admin.id), user_id=str(user.id))
    return ResetLinkOut(url=auth_service.password_reset_url(settings.app_base_url, token))


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(user: TargetUser, admin: CurrentAdmin, db: DbSession) -> None:
    if user.id == admin.id:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Delete your own account on your account page"
        )
    try:
        await admin_service.delete_user(db, user, heir_id=admin.id)
    except (auth_service.OwnsWorldsError, auth_service.OnlyAdminError):
        # Only if something changed in the meantime, such as a new world.
        raise HTTPException(status.HTTP_409_CONFLICT, "Something changed; try again") from None
    log.info("admin_deleted_account", by=str(admin.id), user_id=str(user.id))


@router.patch("/settings", status_code=status.HTTP_204_NO_CONTENT)
async def update_settings(payload: ServerSettingsUpdate, db: DbSession) -> None:
    await admin_service.set_open_signup(db, payload.open_signup)
