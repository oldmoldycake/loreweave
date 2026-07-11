import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.deps import DbSession, WorldContext, require_world_access
from app.schemas.link import EntityLinksOut, ResolvedLink
from app.schemas.relationship import EntityRef
from app.services import wikilinks
from app.services.entities import get_entity_in_world

router = APIRouter(prefix="/worlds/{world_id}/entities/{entity_id}", tags=["links"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]


@router.get("/links")
async def get_entity_links(
    entity_id: uuid.UUID, ctx: Viewer, db: DbSession
) -> EntityLinksOut:
    """What this entity's prose points at — the derived wiki-link layer,
    deliberately separate from explicit relationships."""
    if await get_entity_in_world(db, ctx.world.id, entity_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    resolved, unresolved = await wikilinks.list_links(db, entity_id)
    return EntityLinksOut(
        resolved=[
            ResolvedLink(name=e.name, entity=EntityRef.model_validate(e))
            for e in resolved
        ],
        unresolved=unresolved,
    )


@router.get("/backlinks")
async def get_entity_backlinks(
    entity_id: uuid.UUID, ctx: Viewer, db: DbSession
) -> list[EntityRef]:
    """'Referenced by' — entities whose prose wiki-links to this one."""
    if await get_entity_in_world(db, ctx.world.id, entity_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    return [
        EntityRef.model_validate(e)
        for e in await wikilinks.list_backlinks(db, entity_id)
    ]
