import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.core.text import counted
from app.deps import DbSession, WorldContext, require_world_access
from app.models import Entity, EntityType
from app.schemas.entity import EntityTypeListItem, EntityTypeOut
from app.schemas.entity_type import EntityTypeCreate, EntityTypeUpdate
from app.services import entity_types as svc
from app.services.entities import get_type_in_world
from app.services.worlds import lock_world

# Included BEFORE the entities router: /entities/types is a literal segment
# that /entities/{entity_id} would otherwise capture (v0.3 lesson with
# /relationships/types).
router = APIRouter(prefix="/worlds/{world_id}/entities/types", tags=["entity-types"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]
Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]


@router.get("")
async def list_entity_types(ctx: Viewer, db: DbSession) -> list[EntityTypeListItem]:
    rows = await db.execute(
        select(EntityType, func.count(Entity.id))
        # The world is only for speed: the index on types starts with it. Without
        # that, this would read the entities of all worlds.
        .outerjoin(
            Entity,
            (Entity.entity_type_id == EntityType.id) & (Entity.world_id == EntityType.world_id),
        )
        .where(EntityType.world_id == ctx.world.id)
        .group_by(EntityType.id)
        .order_by(EntityType.sort_order, EntityType.name)
    )
    return [
        EntityTypeListItem(**EntityTypeOut.model_validate(t).model_dump(), entity_count=count)
        for t, count in rows
    ]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_entity_type(
    payload: EntityTypeCreate, ctx: Editor, db: DbSession
) -> EntityTypeOut:
    etype = EntityType(
        world_id=ctx.world.id,
        key=await svc.unique_entity_type_key(db, ctx.world.id, payload.name),
        name=payload.name,
        icon=payload.icon,
        color=payload.color,
        is_builtin=False,
        sort_order=await svc.next_type_sort_order(db, ctx.world.id),
    )
    db.add(etype)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "An entity type with this key already exists"
        ) from None
    await db.refresh(etype)
    return EntityTypeOut.model_validate(etype)


@router.patch("/{type_id}")
async def update_entity_type(
    type_id: uuid.UUID, payload: EntityTypeUpdate, ctx: Editor, db: DbSession
) -> EntityTypeOut:
    etype = await get_type_in_world(db, ctx.world.id, type_id)
    if etype is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity type not found")
    # name/icon/color are cosmetic and editable for ALL types, builtins
    # included; `key` never changes, so nothing downstream re-resolves.
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(etype, field, value)
    await db.commit()
    await db.refresh(etype)
    return EntityTypeOut.model_validate(etype)


@router.delete("/{type_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_entity_type(type_id: uuid.UUID, ctx: Editor, db: DbSession) -> None:
    await lock_world(db, ctx.world.id, in_turn=True)
    etype = await get_type_in_world(db, ctx.world.id, type_id)
    if etype is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity type not found")
    if etype.is_builtin:
        raise HTTPException(status.HTTP_409_CONFLICT, "Built-in types cannot be deleted")
    in_use = await db.scalar(
        select(func.count()).select_from(Entity).where(Entity.entity_type_id == type_id)
    )
    if in_use:
        entities = counted(in_use, "entity still uses", "entities still use")
        raise HTTPException(status.HTTP_409_CONFLICT, f"{entities} this type")
    # Field definitions cascade with the type (FK ondelete=CASCADE).
    await db.delete(etype)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "The type came into use concurrently"
        ) from None
