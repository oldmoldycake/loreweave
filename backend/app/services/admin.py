"""What admins can do to the server and the accounts on it."""

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ServerSettings, User, World, WorldMember
from app.services import auth as auth_service


async def list_users(db: AsyncSession) -> list[tuple[User, int]]:
    """Each with the number of worlds they own."""
    owned = select(func.count()).where(World.owner_id == User.id).scalar_subquery()
    rows = await db.execute(select(User, owned).order_by(User.created_at, User.id))
    return [(user, count) for user, count in rows]


async def set_admin(db: AsyncSession, user: User, is_admin: bool) -> None:
    if not is_admin and await auth_service.is_only_admin(db, user.id):
        raise auth_service.OnlyAdminError
    user.is_admin = is_admin
    await db.commit()


async def delete_user(db: AsyncSession, user: User, *, heir_id: uuid.UUID) -> None:
    """The worlds they own go to `heir_id`, who can hand them on or delete
    them. Deleting them here would take other members' work along."""
    worlds = await auth_service.lock_worlds_of(db, user.id)
    only_admin = await auth_service.is_only_admin(db, user.id)
    for world in worlds:
        if world.owner_id == user.id:
            world.owner_id = heir_id
            await db.merge(WorldMember(world_id=world.id, user_id=heir_id, role="owner"))
    await auth_service.delete_user(db, user, worlds=worlds, only_admin=only_admin)


async def set_open_signup(db: AsyncSession, open_signup: bool) -> None:
    await db.merge(ServerSettings(id=1, open_signup=open_signup))
    await db.commit()
