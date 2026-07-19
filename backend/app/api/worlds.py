from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.deps import CurrentUser, DbSession, WorldContext, require_world_access
from app.models import World
from app.schemas.world import WorldCreate, WorldOut, WorldUpdate
from app.services import worlds as worlds_service

router = APIRouter(prefix="/worlds", tags=["worlds"])

Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]
Viewer = Annotated[WorldContext, Depends(require_world_access())]


def world_out(
    world: World,
    role: str,
    entity_count: int,
    hidden_entity_count: int,
    last_entity_edit: datetime | None,
) -> WorldOut:
    """`role` is the caller's, not the world's — so no from_attributes here."""
    return WorldOut(
        id=world.id,
        name=world.name,
        slug=world.slug,
        description=world.description,
        owner_id=world.owner_id,
        published=world.published,
        role=role,
        entity_count=entity_count,
        hidden_entity_count=hidden_entity_count,
        last_entity_edit=last_entity_edit,
        created_at=world.created_at,
        updated_at=world.updated_at,
    )


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_world(payload: WorldCreate, user: CurrentUser, db: DbSession) -> WorldOut:
    world = await worlds_service.create_world(
        db, user, name=payload.name, description=payload.description
    )
    # A brand-new world cannot have entities yet — no query needed.
    return world_out(world, "owner", 0, 0, None)


@router.get("")
async def list_worlds(user: CurrentUser, db: DbSession) -> list[WorldOut]:
    rows = await worlds_service.list_worlds_for_user(db, user)
    return [world_out(world, role, ec, hec, led) for world, role, ec, hec, led in rows]


@router.get("/{world_id}")
async def get_world(ctx: Viewer, db: DbSession) -> WorldOut:
    ec, hec, led = await worlds_service.world_stats(db, ctx.world.id)
    return world_out(ctx.world, ctx.role, ec, hec, led)


@router.patch("/{world_id}")
async def update_world(payload: WorldUpdate, ctx: Editor, db: DbSession) -> WorldOut:
    if payload.published is not None:
        if ctx.role != "owner":
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the owner can change publishing")
        ctx.world.published = payload.published
    await db.commit()
    await db.refresh(ctx.world)
    ec, hec, led = await worlds_service.world_stats(db, ctx.world.id)
    return world_out(ctx.world, ctx.role, ec, hec, led)
