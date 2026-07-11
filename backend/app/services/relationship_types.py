import re
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import RelationshipType

# (key, forward label, inverse label, is_directional)
BUILTIN_RELATIONSHIP_TYPES: list[tuple[str, str, str, bool]] = [
    ("parent-of", "parent of", "child of", True),
    ("member-of", "member of", "has member", True),
    ("located-in", "located in", "contains", True),
    ("born-in", "born in", "birthplace of", True),
    ("owns", "owns", "owned by", True),
    ("rules", "rules", "ruled by", True),
    ("sibling-of", "sibling of", "sibling of", False),
    ("married-to", "married to", "married to", False),
    ("ally-of", "ally of", "ally of", False),
    ("enemy-of", "enemy of", "enemy of", False),
]


def seed_builtin_relationship_types(db: AsyncSession, world_id: uuid.UUID) -> None:
    """Add built-in relationship types to the session; caller owns the commit."""
    for order, (key, forward, inverse, directional) in enumerate(
        BUILTIN_RELATIONSHIP_TYPES
    ):
        db.add(
            RelationshipType(
                world_id=world_id,
                key=key,
                forward_label=forward,
                inverse_label=inverse,
                is_directional=directional,
                is_symmetric=not directional,
                is_builtin=True,
                sort_order=order,
            )
        )


def _slugify(label: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")
    return slug or "type"


async def unique_type_key(db: AsyncSession, world_id: uuid.UUID, label: str) -> str:
    base = _slugify(label)[:40]
    taken = set(
        (
            await db.scalars(
                select(RelationshipType.key).where(
                    RelationshipType.world_id == world_id,
                    (RelationshipType.key == base)
                    | (RelationshipType.key.like(f"{base}-%")),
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


async def next_sort_order(db: AsyncSession, world_id: uuid.UUID) -> int:
    highest = await db.scalar(
        select(func.max(RelationshipType.sort_order)).where(
            RelationshipType.world_id == world_id
        )
    )
    return (highest if highest is not None else -1) + 1
