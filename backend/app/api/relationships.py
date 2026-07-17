import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import IntegrityError

from app.deps import DbSession, WorldContext, require_world_access
from app.models import Relationship
from app.schemas.relationship import (
    RelationshipCreate,
    RelationshipListPage,
    RelationshipOut,
    RelationshipUpdate,
)
from app.services import calendar_store, dates
from app.services import relationships as svc
from app.services.entities import get_entity_in_world
from app.services.tags import get_or_create_tags, normalize_tag_filters

router = APIRouter(prefix="/worlds/{world_id}/relationships", tags=["relationships"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]
Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_relationship(
    payload: RelationshipCreate, ctx: Editor, db: DbSession
) -> RelationshipOut:
    rtype = await svc.get_type_in_world(db, ctx.world.id, payload.relationship_type_id)
    if rtype is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown relationship type"
        )
    if payload.source_entity_id == payload.target_entity_id:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "An entity cannot relate to itself"
        )
    for entity_id in (payload.source_entity_id, payload.target_entity_id):
        if await get_entity_in_world(db, ctx.world.id, entity_id) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown entity")
    date_values = {f: getattr(payload, f) for f in dates.DATE_FIELDS}
    cal = await calendar_store.get_active_calendar_def(db, ctx.world.id)
    date_error = dates.validate_dates(cal, date_values)
    if date_error is None and not dates.date_range_is_valid(cal, date_values):
        date_error = "End date precedes start date"
    if date_error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, date_error)

    source_id, target_id = svc.canonical_pair(
        rtype, payload.source_entity_id, payload.target_entity_id
    )
    rel = Relationship(
        world_id=ctx.world.id,
        relationship_type_id=rtype.id,
        source_entity_id=source_id,
        target_entity_id=target_id,
        note=payload.note,
        weight=payload.weight,
        **date_values,
    )
    if payload.tags:
        try:
            rel.tags = await get_or_create_tags(db, ctx.world.id, payload.tags)
        except ValueError as exc:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)
            ) from None
    db.add(rel)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "These entities are already linked with this type",
        ) from None
    await db.refresh(rel)
    return RelationshipOut.model_validate(rel)


@router.get("")
async def list_relationships(
    ctx: Viewer,
    db: DbSession,
    entity: Annotated[uuid.UUID | None, Query()] = None,
    type_key: Annotated[str | None, Query(alias="type")] = None,
    tag: Annotated[list[str] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> RelationshipListPage:
    try:
        tag_names = normalize_tag_filters(tag or [])
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    items, total = await svc.list_relationships(
        db, ctx.world.id, entity_id=entity, type_key=type_key,
        tag_names=tag_names, limit=limit, offset=offset,
    )
    return RelationshipListPage(
        items=[RelationshipOut.model_validate(r) for r in items],
        total=total, limit=limit, offset=offset,
    )


@router.get("/{relationship_id}")
async def get_relationship(
    relationship_id: uuid.UUID, ctx: Viewer, db: DbSession
) -> RelationshipOut:
    rel = await svc.get_relationship_in_world(db, ctx.world.id, relationship_id)
    if rel is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Relationship not found")
    return RelationshipOut.model_validate(rel)


@router.patch("/{relationship_id}")
async def update_relationship(
    relationship_id: uuid.UUID, payload: RelationshipUpdate, ctx: Editor, db: DbSession
) -> RelationshipOut:
    rel = await svc.get_relationship_in_world(db, ctx.world.id, relationship_id)
    if rel is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Relationship not found")
    changes = payload.model_dump(exclude_unset=True)
    tag_names = changes.pop("tags", None)
    merged = {f: changes.get(f, getattr(rel, f)) for f in dates.DATE_FIELDS}
    cal = await calendar_store.get_active_calendar_def(db, ctx.world.id)
    date_error = dates.validate_dates(cal, merged)
    if date_error is None and not dates.date_range_is_valid(cal, merged):
        date_error = "End date precedes start date"
    if date_error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, date_error)
    for field, value in changes.items():
        setattr(rel, field, value)
    if tag_names is not None:
        try:
            rel.tags = await get_or_create_tags(db, ctx.world.id, tag_names)
        except ValueError as exc:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)
            ) from None
    await db.commit()
    await db.refresh(rel)
    return RelationshipOut.model_validate(rel)


@router.delete("/{relationship_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_relationship(
    relationship_id: uuid.UUID, ctx: Editor, db: DbSession
) -> None:
    rel = await svc.get_relationship_in_world(db, ctx.world.id, relationship_id)
    if rel is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Relationship not found")
    await db.delete(rel)
    await db.commit()
