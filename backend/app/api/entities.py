import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select

from app.deps import DbSession, WorldContext, require_world_access
from app.models import Entity, EntityType
from app.schemas.entity import (
    EntityCreate,
    EntityListPage,
    EntityOut,
    EntityTypeOut,
    EntityUpdate,
)
from app.services import entities as svc

router = APIRouter(prefix="/worlds/{world_id}/entities", tags=["entities"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]
Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]


def _out(entity, role: str) -> EntityOut:
    out = EntityOut.model_validate(entity)
    if role == "viewer":  # dev notes are editors-only (non-canon, private)
        out.dev_notes = ""
    return out


@router.get("/types")
async def list_entity_types(ctx: Viewer, db: DbSession) -> list[EntityTypeOut]:
    rows = await db.scalars(
        select(EntityType)
        .where(EntityType.world_id == ctx.world.id)
        .order_by(EntityType.sort_order, EntityType.name)
    )
    return [EntityTypeOut.model_validate(t) for t in rows.all()]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_entity(payload: EntityCreate, ctx: Editor, db: DbSession) -> EntityOut:
    if await svc.get_type_in_world(db, ctx.world.id, payload.entity_type_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown entity type")

    entity = Entity(
        world_id=ctx.world.id,
        entity_type_id=payload.entity_type_id,
        name=payload.name,
        slug=await svc.unique_entity_slug(db, ctx.world.id, payload.name),
        summary=payload.summary,
        body=payload.body,
        dev_notes=payload.dev_notes,
    )
    db.add(entity)
    await db.commit()
    await db.refresh(entity)
    return _out(entity, ctx.role)


@router.get("")
async def list_entities(
    ctx: Viewer,
    db: DbSession,
    type_key: Annotated[str | None, Query(alias="type")] = None,
    tag: Annotated[list[str] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> EntityListPage:
    items, total = await svc.list_entities(
        db, ctx.world.id, type_key=type_key, tag_names=tag or [], limit=limit, offset=offset
    )
    return EntityListPage(
        items=[_out(e, ctx.role) for e in items], total=total, limit=limit, offset=offset
    )


@router.get("/{entity_id}")
async def get_entity(entity_id: uuid.UUID, ctx: Viewer, db: DbSession) -> EntityOut:
    entity = await svc.get_entity_in_world(db, ctx.world.id, entity_id)
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    return _out(entity, ctx.role)


@router.patch("/{entity_id}")
async def update_entity(
    entity_id: uuid.UUID, payload: EntityUpdate, ctx: Editor, db: DbSession
) -> EntityOut:
    entity = await svc.get_entity_in_world(db, ctx.world.id, entity_id)
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    changes = payload.model_dump(exclude_unset=True)
    if "entity_type_id" in changes and (
        await svc.get_type_in_world(db, ctx.world.id, changes["entity_type_id"]) is None
    ):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown entity type")
    for field, value in changes.items():
        setattr(entity, field, value)
    await db.commit()
    await db.refresh(entity)
    return _out(entity, ctx.role)


@router.delete("/{entity_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_entity(entity_id: uuid.UUID, ctx: Editor, db: DbSession) -> None:
    entity = await svc.get_entity_in_world(db, ctx.world.id, entity_id)
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    await db.delete(entity)
    await db.commit()
