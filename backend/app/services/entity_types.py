import re
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import EntityType

# (key, display name, lucide icon name, hex color)
BUILTIN_ENTITY_TYPES: list[tuple[str, str, str, str]] = [
    ("person", "Person", "user", "#6366f1"),
    ("place", "Place", "map-pin", "#10b981"),
    ("event", "Event", "calendar", "#f59e0b"),
    ("organization", "Organization", "landmark", "#8b5cf6"),
    ("magic_system", "Magic System", "sparkles", "#d946ef"),
    ("item", "Item", "gem", "#f43f5e"),
    ("creature", "Creature", "paw-print", "#84cc16"),
    ("culture", "Culture", "scroll", "#06b6d4"),
]


def seed_builtin_types(db: AsyncSession, world_id: uuid.UUID) -> None:
    """Add built-in entity types to the session; caller owns the commit."""
    for order, (key, name, icon, color) in enumerate(BUILTIN_ENTITY_TYPES):
        db.add(
            EntityType(
                world_id=world_id, key=key, name=name, icon=icon,
                color=color, is_builtin=True, sort_order=order,
            )
        )


def _slugify_key(name: str) -> str:
    key = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return key or "type"


async def unique_entity_type_key(
    db: AsyncSession, world_id: uuid.UUID, name: str
) -> str:
    base = _slugify_key(name)[:40]
    taken = set(
        (
            await db.scalars(
                select(EntityType.key).where(
                    EntityType.world_id == world_id,
                    (EntityType.key == base) | (EntityType.key.like(f"{base}-%")),
                )
            )
        ).all()
    )
    if base not in taken:
        return base
    n = 2
    while f"{base}-{n}" in taken:
        n += 1
    return f"{base}-{n}"


async def next_type_sort_order(db: AsyncSession, world_id: uuid.UUID) -> int:
    highest = await db.scalar(
        select(func.max(EntityType.sort_order)).where(EntityType.world_id == world_id)
    )
    return (highest if highest is not None else -1) + 1
