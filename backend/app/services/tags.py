import re
import uuid

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, EntityTag, Tag
from app.services.batch import merge_tags, remove_tags


def normalize_tag_name(raw: str) -> str:
    name = re.sub(r"\s+", "-", raw.strip().lstrip("#").lower())
    if not name or len(name) > 100:
        raise ValueError("Tag name must be 1-100 characters")
    return name


async def get_or_create_tags(db: AsyncSession, world_id: uuid.UUID, names: list[str]) -> list[Tag]:
    normalized = sorted({normalize_tag_name(n) for n in names})
    if not normalized:
        return []
    # Concurrency-safe: a parallel request creating the same name must not
    # bubble up as IntegrityError at commit (unique world_id+name).
    # ON CONFLICT DO NOTHING blocks on the racing row until its transaction
    # resolves, then skips; the follow-up SELECT sees the winner either way.
    await db.execute(
        pg_insert(Tag)
        .values([{"id": uuid.uuid4(), "world_id": world_id, "name": name} for name in normalized])
        .on_conflict_do_nothing(index_elements=["world_id", "name"])
    )
    rows = await db.scalars(
        select(Tag).where(Tag.world_id == world_id, Tag.name.in_(normalized)).order_by(Tag.name)
    )
    return list(rows.all())


async def set_entity_tags(db: AsyncSession, entity: Entity, names: list[str]) -> list[Tag]:
    tags = await get_or_create_tags(db, entity.world_id, names)
    entity.tags = tags
    await db.commit()
    return tags


async def change_entity_tags(
    db: AsyncSession, entity: Entity, add: list[str], remove: list[str]
) -> list[Tag]:
    """Leaves the tags that aren't named as they are. The caller has locked the
    entity, so that two changes at once can't write over each other."""
    removed = {normalize_tag_name(n) for n in remove}
    if removed & {normalize_tag_name(n) for n in add}:
        raise ValueError("A tag can't be both added and removed")
    remove_tags(entity, removed)
    merge_tags(entity, await get_or_create_tags(db, entity.world_id, add))
    await db.commit()
    # In the database's order, as whoever reads the entity gets them.
    await db.refresh(entity, ["tags"])
    return entity.tags


def normalize_tag_filters(names: list[str]) -> list[str]:
    """Shared by the entity and relationship list endpoints: `tag` query
    params accept any user spelling ('#Canon ') and filter on the canonical
    form. Raises ValueError on unusable names."""
    return [normalize_tag_name(n) for n in names]


async def list_tags_with_counts(
    db: AsyncSession, world_id: uuid.UUID, *, limit: int, offset: int
) -> tuple[list[tuple[Tag, int]], int]:
    query = (
        select(Tag, func.count(EntityTag.entity_id))
        .outerjoin(EntityTag, EntityTag.tag_id == Tag.id)
        .where(Tag.world_id == world_id)
        .group_by(Tag.id)
    )
    total = await db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = await db.execute(query.order_by(Tag.name).limit(limit).offset(offset))
    return [(tag, count) for tag, count in rows.all()], total
