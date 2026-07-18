import uuid

from sqlalchemy import func, or_, select, union_all
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, Media, Relationship, RelationshipType

# Hard per-response cap. Read via module global at call time (tests patch it).
NODE_CAP = 100


async def _node_payloads(
    db: AsyncSession,
    world_id: uuid.UUID,
    included: set[uuid.UUID],
    has_more: dict[uuid.UUID, bool],
) -> list[dict]:
    """Node dicts for `included`, name-ordered, enriched with total degree
    and portrait info. Degree counts EVERY in-world relationship touching the
    entity — identity info, deliberately independent of any type filter."""
    src = select(Relationship.source_entity_id.label("eid")).where(
        Relationship.world_id == world_id
    )
    tgt = select(Relationship.target_entity_id.label("eid")).where(
        Relationship.world_id == world_id
    )
    endpoints = union_all(src, tgt).subquery()
    degree_rows = await db.execute(
        select(endpoints.c.eid, func.count())
        .where(endpoints.c.eid.in_(included))
        .group_by(endpoints.c.eid)
    )
    degree = dict(degree_rows.all())

    portrait_rows = await db.execute(
        select(Media.entity_id, Media.id, Media.thumb_status).where(
            Media.entity_id.in_(included), Media.media_role == "portrait"
        )
    )
    # Partial unique index guarantees at most one portrait per entity.
    portraits = {r.entity_id: (r.id, r.thumb_status) for r in portrait_rows}

    entities = (
        await db.scalars(
            select(Entity)
            .where(Entity.id.in_(included), Entity.world_id == world_id)
            .order_by(Entity.name)
        )
    ).all()
    nodes = []
    for e in entities:
        portrait = portraits.get(e.id)
        nodes.append(
            {
                "id": e.id,
                "name": e.name,
                "slug": e.slug,
                "entity_type_id": e.entity_type_id,
                "has_more": has_more.get(e.id, False),
                "summary": e.summary,
                "degree": degree.get(e.id, 0),
                "portrait_media_id": portrait[0] if portrait else None,
                "portrait_thumb_ready": bool(portrait and portrait[1] == "ready"),
            }
        )
    return nodes


async def _touching(
    db: AsyncSession,
    world_id: uuid.UUID,
    ids: set[uuid.UUID],
    type_ids: set[uuid.UUID] | None,
):
    """All relationship rows with at least one endpoint in `ids`."""
    query = (
        select(
            Relationship.id,
            Relationship.source_entity_id,
            Relationship.target_entity_id,
            RelationshipType.key,
            RelationshipType.forward_label,
            RelationshipType.is_directional,
        )
        .join(
            RelationshipType,
            Relationship.relationship_type_id == RelationshipType.id,
        )
        .where(
            Relationship.world_id == world_id,
            or_(
                Relationship.source_entity_id.in_(ids),
                Relationship.target_entity_id.in_(ids),
            ),
        )
    )
    if type_ids is not None:
        query = query.where(Relationship.relationship_type_id.in_(type_ids))
    return (await db.execute(query)).all()


async def build_graph(
    db: AsyncSession,
    world_id: uuid.UUID,
    root_id: uuid.UUID,
    *,
    depth: int,
    type_keys: list[str],
) -> dict:
    type_ids: set[uuid.UUID] | None = None
    if type_keys:
        type_ids = set(
            (
                await db.scalars(
                    select(RelationshipType.id).where(
                        RelationshipType.world_id == world_id,
                        RelationshipType.key.in_(type_keys),
                    )
                )
            ).all()
        )

    included: set[uuid.UUID] = {root_id}
    frontier: list[uuid.UUID] = [root_id]
    truncated = False

    for _ in range(depth):
        if not frontier:
            break
        rows = await _touching(db, world_id, set(frontier), type_ids)
        candidates = (
            {r.source_entity_id for r in rows} | {r.target_entity_id for r in rows}
        ) - included
        if not candidates:
            break
        # Name order makes truncation deterministic.
        ordered = (
            await db.scalars(
                select(Entity.id)
                .where(Entity.id.in_(candidates), Entity.world_id == world_id)
                .order_by(Entity.name, Entity.id)
            )
        ).all()
        frontier = []
        for entity_id in ordered:
            if len(included) >= NODE_CAP:
                truncated = True
                break
            included.add(entity_id)
            frontier.append(entity_id)
        if truncated:
            break

    # One boundary pass: rows fully inside are edges (induced subgraph);
    # rows crossing the boundary mark their inside endpoint as expandable.
    rows = await _touching(db, world_id, included, type_ids)
    edges = []
    has_more: dict[uuid.UUID, bool] = {}
    for row in rows:
        inside_source = row.source_entity_id in included
        inside_target = row.target_entity_id in included
        if inside_source and inside_target:
            edges.append(
                {
                    "id": row.id,
                    "source": row.source_entity_id,
                    "target": row.target_entity_id,
                    "type_key": row.key,
                    "label": row.forward_label,
                    "is_directional": row.is_directional,
                }
            )
        elif inside_source:
            has_more[row.source_entity_id] = True
        else:
            has_more[row.target_entity_id] = True

    nodes = await _node_payloads(db, world_id, included, has_more)
    return {"root": root_id, "truncated": truncated, "nodes": nodes, "edges": edges}
