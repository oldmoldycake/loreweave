from typing import Annotated

from fastapi import APIRouter, Depends, status

from app.deps import CurrentUser, DbSession, WorldContext, require_world_access
from app.models import World
from app.schemas.world import WorldCreate, WorldOut
from app.services import worlds as worlds_service

router = APIRouter(prefix="/worlds", tags=["worlds"])


def world_out(world: World, role: str) -> WorldOut:
    """`role` is the caller's, not the world's — so no from_attributes here."""
    return WorldOut(
        id=world.id,
        name=world.name,
        slug=world.slug,
        description=world.description,
        owner_id=world.owner_id,
        role=role,
        created_at=world.created_at,
        updated_at=world.updated_at,
    )


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_world(payload: WorldCreate, user: CurrentUser, db: DbSession) -> WorldOut:
    world = await worlds_service.create_world(
        db, user, name=payload.name, description=payload.description
    )
    return world_out(world, "owner")


@router.get("")
async def list_worlds(user: CurrentUser, db: DbSession) -> list[WorldOut]:
    pairs = await worlds_service.list_worlds_for_user(db, user)
    return [world_out(world, role) for world, role in pairs]


@router.get("/{world_id}")
async def get_world(ctx: Annotated[WorldContext, Depends(require_world_access())]) -> WorldOut:
    return world_out(ctx.world, ctx.role)
