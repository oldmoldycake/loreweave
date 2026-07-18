"""Public-surface helpers: world resolution gated on the published flag."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import World


async def get_published_world(db: AsyncSession, world_slug: str) -> World | None:
    return (
        await db.execute(select(World).where(World.slug == world_slug, World.published.is_(True)))
    ).scalar_one_or_none()
