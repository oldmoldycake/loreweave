import re
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, EntityTag, Tag


def normalize_tag_name(raw: str) -> str:
    name = re.sub(r"\s+", "-", raw.strip().lstrip("#").lower())
    if not name or len(name) > 100:
        raise ValueError("Tag name must be 1-100 characters")
    return name


# TODO(merge): dedupe with services.entities.get_entity_in_world
async def _get_entity_in_world(
    db: AsyncSession, world_id: uuid.UUID, entity_id: uuid.UUID
) -> Entity | None:
    return await db.scalar(
        select(Entity).where(Entity.id == entity_id, Entity.world_id == world_id)
    )


async def get_or_create_tags(
    db: AsyncSession, world_id: uuid.UUID, names: list[str]
) -> list[Tag]:
    normalized = sorted({normalize_tag_name(n) for n in names})
    existing = {
        t.name: t
        for t in (
            await db.scalars(
                select(Tag).where(Tag.world_id == world_id, Tag.name.in_(normalized))
            )
        ).all()
    }
    result = []
    for name in normalized:
        tag = existing.get(name)
        if tag is None:
            tag = Tag(world_id=world_id, name=name)
            db.add(tag)
        result.append(tag)
    await db.flush()
    return result


async def set_entity_tags(db: AsyncSession, entity: Entity, names: list[str]) -> list[Tag]:
    tags = await get_or_create_tags(db, entity.world_id, names)
    entity.tags = tags
    await db.commit()
    return tags


async def list_tags_with_counts(
    db: AsyncSession, world_id: uuid.UUID
) -> list[tuple[Tag, int]]:
    rows = await db.execute(
        select(Tag, func.count(EntityTag.entity_id))
        .outerjoin(EntityTag, EntityTag.tag_id == Tag.id)
        .where(Tag.world_id == world_id)
        .group_by(Tag.id)
        .order_by(Tag.name)
    )
    return [(tag, count) for tag, count in rows.all()]
