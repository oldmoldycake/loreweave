import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.deps import DbSession, WorldContext, require_world_access
from app.models import FieldDefinition
from app.schemas.field import (
    FieldDefinitionCreate,
    FieldDefinitionOut,
    FieldDefinitionUpdate,
)
from app.services import fields as svc
from app.services.entities import get_type_in_world

router = APIRouter(
    prefix="/worlds/{world_id}/entities/types/{type_id}/fields", tags=["fields"]
)

Viewer = Annotated[WorldContext, Depends(require_world_access())]
Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]


@router.get("")
async def list_field_definitions(
    type_id: uuid.UUID, ctx: Viewer, db: DbSession
) -> list[FieldDefinitionOut]:
    if await get_type_in_world(db, ctx.world.id, type_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity type not found")
    rows = await db.scalars(
        select(FieldDefinition)
        .where(
            FieldDefinition.world_id == ctx.world.id,
            FieldDefinition.entity_type_id == type_id,
        )
        .order_by(FieldDefinition.sort_order, FieldDefinition.label)
    )
    return [FieldDefinitionOut.model_validate(f) for f in rows.all()]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_field_definition(
    type_id: uuid.UUID, payload: FieldDefinitionCreate, ctx: Editor, db: DbSession
) -> FieldDefinitionOut:
    if await get_type_in_world(db, ctx.world.id, type_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity type not found")
    try:
        config = await svc.validate_field_config(
            db, ctx.world.id, payload.field_type, payload.config
        )
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    definition = FieldDefinition(
        world_id=ctx.world.id,
        entity_type_id=type_id,
        key=await svc.unique_field_key(db, type_id, payload.label),
        label=payload.label,
        field_type=payload.field_type,
        config=config,
        required=payload.required,
        sort_order=await svc.next_field_sort_order(db, type_id),
    )
    db.add(definition)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "A field with this key already exists on this type",
        ) from None
    await db.refresh(definition)
    return FieldDefinitionOut.model_validate(definition)


@router.patch("/{field_id}")
async def update_field_definition(
    type_id: uuid.UUID,
    field_id: uuid.UUID,
    payload: FieldDefinitionUpdate,
    ctx: Editor,
    db: DbSession,
) -> FieldDefinitionOut:
    definition = await svc.get_field_in_world(db, ctx.world.id, type_id, field_id)
    if definition is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Field definition not found")
    changes = payload.model_dump(exclude_unset=True)
    if "config" in changes:
        # Shrinking options can strand stored values: they still display
        # (reads don't validate) but fail the next write. Accepted.
        try:
            changes["config"] = await svc.validate_field_config(
                db, ctx.world.id, definition.field_type, changes["config"]
            )
        except ValueError as exc:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)
            ) from None
    for field, value in changes.items():
        setattr(definition, field, value)
    await db.commit()
    await db.refresh(definition)
    return FieldDefinitionOut.model_validate(definition)


@router.delete("/{field_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_field_definition(
    type_id: uuid.UUID, field_id: uuid.UUID, ctx: Editor, db: DbSession
) -> None:
    """Always allowed, even when entities hold values for this definition:
    those become orphaned keys, ignored and stripped from every read; the
    stored JSONB is never rewritten."""
    definition = await svc.get_field_in_world(db, ctx.world.id, type_id, field_id)
    if definition is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Field definition not found")
    await db.delete(definition)
    await db.commit()
