from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.deps import DbSession, WorldContext, require_world_access
from app.schemas.search import SearchResult
from app.services.search import search_entities

router = APIRouter(prefix="/worlds/{world_id}/search", tags=["search"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]


@router.get("")
async def search_world(
    ctx: Viewer,
    db: DbSession,
    q: Annotated[str, Query(min_length=2, max_length=200)],
) -> list[SearchResult]:
    rows = await search_entities(db, ctx.world.id, q)
    return [SearchResult(**row) for row in rows]
