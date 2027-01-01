import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, Relationship, Tag
from app.services.fields import merge_custom_fields
from app.services.worlds import lock_world


async def load_entities_in_world(
    db: AsyncSession, world_id: uuid.UUID, entity_ids: list[uuid.UUID], *, lock: bool = False
) -> list[Entity]:
    """All requested entities (deduplicated), or LookupError if ANY id is
    not in this world — batches are all-or-nothing. For `lock`, see
    get_entity_in_world; in id order, so that two batches can't end up
    waiting for each other."""
    unique_ids = set(entity_ids)
    query = select(Entity).where(Entity.world_id == world_id, Entity.id.in_(unique_ids))
    if lock:
        await lock_world(db, world_id)
        query = query.order_by(Entity.id).with_for_update(key_share=True)
    entities = (await db.scalars(query)).all()
    if len(entities) != len(unique_ids):
        raise LookupError("Entity not found")
    return list(entities)


def merge_tags(entity: Entity, tags: list[Tag]) -> None:
    """Union by id, kept in name order (matches the relationship ordering)."""
    by_id = {t.id: t for t in entity.tags} | {t.id: t for t in tags}
    entity.tags = sorted(by_id.values(), key=lambda t: t.name)


def remove_tags(entity: Entity, names: set[str]) -> None:
    entity.tags = [t for t in entity.tags if t.name not in names]


def set_field(entity: Entity, field_id: str, value: Any) -> None:
    # Reassign, never mutate: JSONB changes are only tracked on assignment.
    entity.custom_fields = merge_custom_fields(entity.custom_fields, {field_id: value})


async def existing_pairs(
    db: AsyncSession, relationship_type_id: uuid.UUID, target_id: uuid.UUID
) -> set[tuple[uuid.UUID, uuid.UUID]]:
    """(source, target) pairs already stored for this type touching the
    batch target — compared against canonical_pair() output, so symmetric
    mirrors are caught too."""
    rows = await db.execute(
        select(Relationship.source_entity_id, Relationship.target_entity_id).where(
            Relationship.relationship_type_id == relationship_type_id,
            (Relationship.source_entity_id == target_id)
            | (Relationship.target_entity_id == target_id),
        )
    )
    return {(source_id, tgt_id) for source_id, tgt_id in rows.all()}
