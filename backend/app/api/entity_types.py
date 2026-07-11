from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import select

from app.deps import DbSession, WorldContext, require_world_access
from app.models import EntityType
from app.schemas.entity import EntityTypeOut

# Included BEFORE the entities router: /entities/types is a literal segment
# that /entities/{entity_id} would otherwise capture (v0.3 lesson with
# /relationships/types).
router = APIRouter(prefix="/worlds/{world_id}/entities/types", tags=["entity-types"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]


@router.get("")
async def list_entity_types(ctx: Viewer, db: DbSession) -> list[EntityTypeOut]:
    rows = await db.scalars(
        select(EntityType)
        .where(EntityType.world_id == ctx.world.id)
        .order_by(EntityType.sort_order, EntityType.name)
    )
    return [EntityTypeOut.model_validate(t) for t in rows.all()]
