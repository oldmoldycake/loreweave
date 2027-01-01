import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.deps import DbSession, WorldContext, require_world_access
from app.models import Tag
from app.schemas.entity import TagOut
from app.schemas.tag import (
    TagChanges,
    TagCreate,
    TagListPage,
    TagNamesIn,
    TagWithCount,
)
from app.services import tags as svc
from app.services.entities import get_entity_in_world

router = APIRouter(prefix="/worlds/{world_id}", tags=["tags"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]
Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]


@router.get("/tags")
async def list_tags(
    ctx: Viewer,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> TagListPage:
    rows, total = await svc.list_tags_with_counts(db, ctx.world.id, limit=limit, offset=offset)
    return TagListPage(
        items=[TagWithCount(id=tag.id, name=tag.name, entity_count=count) for tag, count in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.post("/tags", status_code=status.HTTP_201_CREATED)
async def create_tag(payload: TagCreate, ctx: Editor, db: DbSession) -> TagOut:
    try:
        name = svc.normalize_tag_name(payload.name)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    tag = Tag(world_id=ctx.world.id, name=name)
    db.add(tag)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Tag already exists") from None
    return TagOut.model_validate(tag)


@router.delete("/tags/{tag_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_tag(tag_id: uuid.UUID, ctx: Editor, db: DbSession) -> None:
    tag = await db.scalar(select(Tag).where(Tag.id == tag_id, Tag.world_id == ctx.world.id))
    if tag is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Tag not found")
    await db.delete(tag)
    await db.commit()


@router.put("/entities/{entity_id}/tags")
async def set_entity_tags(
    entity_id: uuid.UUID, payload: TagNamesIn, ctx: Editor, db: DbSession
) -> list[TagOut]:
    entity = await get_entity_in_world(db, ctx.world.id, entity_id, lock="exclusive")
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    try:
        tags = await svc.set_entity_tags(db, entity, payload.names)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    return [TagOut.model_validate(t) for t in tags]


@router.patch("/entities/{entity_id}/tags")
async def change_entity_tags(
    entity_id: uuid.UUID, payload: TagChanges, ctx: Editor, db: DbSession
) -> list[TagOut]:
    entity = await get_entity_in_world(db, ctx.world.id, entity_id, lock="exclusive")
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    try:
        tags = await svc.change_entity_tags(db, entity, payload.add, payload.remove)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    return [TagOut.model_validate(t) for t in tags]
