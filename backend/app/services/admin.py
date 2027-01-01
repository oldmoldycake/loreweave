"""What admins can do to the server and the accounts on it."""

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ServerSettings, User, World, WorldMember
from app.services import auth as auth_service
from app.services.invitations import withdraw_from_member


async def list_users(db: AsyncSession) -> list[tuple[User, int]]:
    """Each with the number of worlds they own."""
    owned = select(func.count()).where(World.owner_id == User.id).scalar_subquery()
    rows = await db.execute(select(User, owned).order_by(User.created_at, User.id))
    return [(user, count) for user, count in rows]


async def set_admin(db: AsyncSession, user: User, is_admin: bool) -> None:
    if not is_admin and not await auth_service.is_another_admin(db, user.id):
        raise auth_service.OnlyAdminError
    user.is_admin = is_admin
    await db.commit()


async def delete_user(db: AsyncSession, user: User, *, heir_id: uuid.UUID) -> None:
    """The worlds they own go to `heir_id`, who can hand them on or delete
    them. Deleting them here would take other members' work along."""
    worlds = await db.scalars(
        select(World)
        .where(World.owner_id == user.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    for world in worlds.all():
        world.owner_id = heir_id
        await db.merge(WorldMember(world_id=world.id, user_id=heir_id, role="owner"))
        await withdraw_from_member(db, world.id, heir_id)
    await auth_service.delete_user(db, user)


async def set_open_signup(db: AsyncSession, open_signup: bool) -> None:
    await db.merge(ServerSettings(id=1, open_signup=open_signup))
    await db.commit()
