from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User, World, WorldMember
from app.services.calendar_store import create_default_calendar
from app.services.entity_types import seed_builtin_types
from app.services.relationship_types import seed_builtin_relationship_types
from app.services.slugs import slugify_key


async def _unique_slug(db: AsyncSession, name: str) -> str:
    base = slugify_key(name, "world")[:200]
    taken = set(
        (
            await db.scalars(
                select(World.slug).where((World.slug == base) | (World.slug.like(f"{base}-%")))
            )
        ).all()
    )
    if base not in taken:
        return base
    n = 2
    while f"{base}-{n}" in taken:
        n += 1
    return f"{base}-{n}"


async def create_world(db: AsyncSession, owner: User, *, name: str, description: str) -> World:
    world = World(
        name=name,
        slug=await _unique_slug(db, name),
        description=description,
        owner_id=owner.id,
    )
    db.add(world)
    await db.flush()
    db.add(WorldMember(world_id=world.id, user_id=owner.id, role="owner"))
    seed_builtin_types(db, world.id)
    seed_builtin_relationship_types(db, world.id)
    create_default_calendar(db, world.id)
    await db.commit()
    await db.refresh(world)
    return world


async def list_worlds_for_user(
    db: AsyncSession, user: User
) -> list[tuple[World, str]]:
    result = await db.execute(
        select(World, WorldMember.role)
        .join(WorldMember, WorldMember.world_id == World.id)
        .where(WorldMember.user_id == user.id)
        .order_by(World.created_at)
    )
    return [(world, role) for world, role in result.all()]
