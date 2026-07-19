import uuid
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, User, World, WorldMember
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
) -> list[tuple[World, str, int, int, datetime | None]]:
    """(world, caller's role, entity_count, hidden_entity_count,
    last_entity_edit) per world — the latter three via correlated
    subqueries so an N-world list stays a single query instead of N+1
    per-world lookups."""
    entity_count = (
        select(func.count()).where(Entity.world_id == World.id).correlate(World).scalar_subquery()
    )
    hidden_entity_count = (
        select(func.count())
        .where(Entity.world_id == World.id, Entity.hidden_from_public.is_(True))
        .correlate(World)
        .scalar_subquery()
    )
    last_entity_edit = (
        select(func.max(Entity.updated_at))
        .where(Entity.world_id == World.id)
        .correlate(World)
        .scalar_subquery()
    )
    result = await db.execute(
        select(World, WorldMember.role, entity_count, hidden_entity_count, last_entity_edit)
        .join(WorldMember, WorldMember.world_id == World.id)
        .where(WorldMember.user_id == user.id)
        .order_by(World.created_at)
    )
    return [(world, role, ec or 0, hec or 0, led) for world, role, ec, hec, led in result.all()]


async def world_stats(db: AsyncSession, world_id: uuid.UUID) -> tuple[int, int, datetime | None]:
    """(entity_count, hidden_entity_count, last_entity_edit) for a single
    world — the create/get/update routes' equivalent of the LIST endpoint's
    correlated subqueries, just as a direct query since there's only one
    world in play."""
    count, hidden_count, last_edit = (
        await db.execute(
            select(
                func.count(Entity.id),
                func.count(Entity.id).filter(Entity.hidden_from_public.is_(True)),
                func.max(Entity.updated_at),
            ).where(Entity.world_id == world_id)
        )
    ).one()
    return count or 0, hidden_count or 0, last_edit
