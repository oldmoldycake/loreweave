import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.deps import DbSession, WorldContext, require_world_access
from app.schemas.graph import GraphOut, GraphOverviewOut
from app.services.entities import get_entity_in_world
from app.services.graph import build_graph, build_overview

router = APIRouter(prefix="/worlds/{world_id}/graph", tags=["graph"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]


@router.get("")
async def get_graph(
    ctx: Viewer,
    db: DbSession,
    root: Annotated[uuid.UUID, Query()],
    depth: Annotated[int, Query(ge=1, le=3)] = 1,
    types: Annotated[list[str] | None, Query()] = None,
) -> GraphOut:
    if await get_entity_in_world(db, ctx.world.id, root) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    graph = await build_graph(
        db, ctx.world.id, root, depth=depth, type_keys=types or []
    )
    return GraphOut(**graph)


@router.get("/overview")
async def get_graph_overview(
    ctx: Viewer,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 40,
) -> GraphOverviewOut:
    return GraphOverviewOut(**await build_overview(db, ctx.world.id, limit=limit))
