from typing import Annotated

from fastapi import APIRouter, Depends, status

from app.deps import CurrentUser, DbSession, WorldContext, require_world_access
from app.schemas.world import WorldCreate, WorldOut
from app.services import worlds as worlds_service

router = APIRouter(prefix="/worlds", tags=["worlds"])


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_world(payload: WorldCreate, user: CurrentUser, db: DbSession) -> WorldOut:
    world = await worlds_service.create_world(
        db, user, name=payload.name, description=payload.description
    )
    return WorldOut.model_validate(world)


@router.get("")
async def list_worlds(user: CurrentUser, db: DbSession) -> list[WorldOut]:
    worlds = await worlds_service.list_worlds_for_user(db, user)
    return [WorldOut.model_validate(w) for w in worlds]


@router.get("/{world_id}")
async def get_world(ctx: Annotated[WorldContext, Depends(require_world_access())]) -> WorldOut:
    return WorldOut.model_validate(ctx.world)
