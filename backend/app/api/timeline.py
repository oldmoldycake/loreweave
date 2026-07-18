from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.deps import DbSession, WorldContext, require_world_access
from app.schemas.relationship import EntityRef
from app.schemas.timeline import (
    TimelineEntityItem,
    TimelineOut,
    TimelineRelationshipItem,
)
from app.services import calendar_store
from app.services import timeline as svc

router = APIRouter(prefix="/worlds/{world_id}/timeline", tags=["timeline"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]


@router.get("")
async def get_timeline(
    ctx: Viewer,
    db: DbSession,
    types: Annotated[list[str] | None, Query()] = None,
    relationships: Annotated[bool, Query()] = False,
) -> TimelineOut:
    cal = await calendar_store.get_active_calendar_def(db, ctx.world.id)
    entities, ents_truncated = await svc.dated_entities(db, ctx.world.id, types or [], cal)
    rel_items: list[TimelineRelationshipItem] = []
    rels_truncated = False
    if relationships:
        pairs, rels_truncated = await svc.dated_relationships(db, ctx.world.id, cal)
        rel_items = [
            TimelineRelationshipItem(
                id=rel.id,
                type_key=rtype.key,
                label=rtype.forward_label,
                source=EntityRef.model_validate(rel.source),
                target=EntityRef.model_validate(rel.target),
                note=rel.note,
                start_era_id=rel.start_era_id,
                start_year=rel.start_year,
                start_month=rel.start_month,
                start_day=rel.start_day,
                end_era_id=rel.end_era_id,
                end_year=rel.end_year,
                end_month=rel.end_month,
                end_day=rel.end_day,
            )
            for rel, rtype in pairs
        ]
    return TimelineOut(
        entities=[TimelineEntityItem.model_validate(e) for e in entities],
        relationships=rel_items,
        truncated=ents_truncated or rels_truncated,
    )
