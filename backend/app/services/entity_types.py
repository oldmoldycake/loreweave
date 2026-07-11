import uuid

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
