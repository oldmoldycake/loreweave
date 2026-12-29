"""An entity's history. For editors only: it has dev notes in it, and things
that were taken out again for a reason. There's no route to go back to a
version, that's a normal update with the old values."""

import uuid
from typing import Annotated, get_args

from fastapi import APIRouter, Depends, HTTPException, Path, Query, status

from app.deps import DbSession, WorldContext, require_world_access
from app.models import EntityVersion
from app.schemas.entity_version import (
    Change,
    EntityVersionContent,
    EntityVersionListItem,
    EntityVersionOut,
    EntityVersionPage,
)
from app.services import entity_versions as svc
from app.services.dates import DATE_FIELDS
from app.services.entities import get_entity_in_world
from app.services.fields import field_ids_by_type, strip_orphans

router = APIRouter(
    prefix="/worlds/{world_id}/entities/{entity_id}/versions", tags=["entity-versions"]
)

Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]

_CHANGES = {"entity_type_id": "type", **dict.fromkeys(DATE_FIELDS, "dates")}


@router.get("")
async def list_entity_versions(
    entity_id: uuid.UUID,
    ctx: Editor,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> EntityVersionPage:
    if await get_entity_in_world(db, ctx.world.id, entity_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    versions, total = await svc.list_versions(db, entity_id, limit=limit, offset=offset)
    items = []
    for version in versions:
        changes = {_CHANGES.get(name, name) for name in version.changes}
        items.append(
            EntityVersionListItem(
                number=version.number,
                created_at=version.created_at,
                author=version.author,
                changes=[change for change in get_args(Change) if change in changes],
            )
        )
    return EntityVersionPage(items=items, total=total)


@router.get("/{number}")
async def get_entity_version(
    entity_id: uuid.UUID,
    number: Annotated[int, Path(ge=1, le=2_147_483_647)],
    ctx: Editor,
    db: DbSession,
) -> EntityVersionOut:
    if await get_entity_in_world(db, ctx.world.id, entity_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    found = await svc.get_version(db, entity_id, number)
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found")
    version, author, previous = found
    field_ids = await field_ids_by_type(db, ctx.world.id)

    def content(row: EntityVersion) -> EntityVersionContent:
        out = EntityVersionContent.model_validate(row)
        out.custom_fields = strip_orphans(
            out.custom_fields, field_ids.get(row.entity_type_id, set())
        )
        return out

    return EntityVersionOut(
        **content(version).model_dump(),
        number=version.number,
        created_at=version.created_at,
        author=author,
        previous=content(previous) if previous else None,
    )
