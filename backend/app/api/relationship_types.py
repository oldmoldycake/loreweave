import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.core.text import counted
from app.deps import DbSession, WorldContext, require_world_access
from app.models import Relationship, RelationshipType
from app.schemas.relationship_type import (
    RelationshipTypeCreate,
    RelationshipTypeOut,
    RelationshipTypeUpdate,
)
from app.services import relationship_types as svc
from app.services.relationships import get_type_in_world

router = APIRouter(prefix="/worlds/{world_id}/relationships/types", tags=["relationships"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]
Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]


@router.get("")
async def list_relationship_types(ctx: Viewer, db: DbSession) -> list[RelationshipTypeOut]:
    rows = await db.scalars(
        select(RelationshipType)
        .where(RelationshipType.world_id == ctx.world.id)
        .order_by(RelationshipType.sort_order, RelationshipType.forward_label)
    )
    return [RelationshipTypeOut.model_validate(t) for t in rows.all()]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_relationship_type(
    payload: RelationshipTypeCreate, ctx: Editor, db: DbSession
) -> RelationshipTypeOut:
    if payload.is_directional and payload.inverse_label is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Directional types need an inverse label",
        )
    # Symmetric types read one label from both ends.
    inverse = payload.inverse_label if payload.is_directional else payload.forward_label
    rtype = RelationshipType(
        world_id=ctx.world.id,
        key=await svc.unique_type_key(db, ctx.world.id, payload.forward_label),
        forward_label=payload.forward_label,
        inverse_label=inverse,
        is_directional=payload.is_directional,
        is_symmetric=not payload.is_directional,
        is_builtin=False,
        sort_order=await svc.next_sort_order(db, ctx.world.id),
    )
    db.add(rtype)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "A relationship type with this name already exists",
        ) from None
    await db.refresh(rtype)
    return RelationshipTypeOut.model_validate(rtype)


@router.patch("/{type_id}")
async def update_relationship_type(
    type_id: uuid.UUID, payload: RelationshipTypeUpdate, ctx: Editor, db: DbSession
) -> RelationshipTypeOut:
    rtype = await get_type_in_world(db, ctx.world.id, type_id)
    if rtype is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Relationship type not found")
    if rtype.is_builtin:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Built-in relationship types cannot be edited"
        )
    changes = payload.model_dump(exclude_unset=True)
    if rtype.is_symmetric and "inverse_label" in changes:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Symmetric types read one label from both ends",
        )
    for field, value in changes.items():
        setattr(rtype, field, value)
    if rtype.is_symmetric:
        rtype.inverse_label = rtype.forward_label  # keep the invariant
    await db.commit()
    await db.refresh(rtype)
    return RelationshipTypeOut.model_validate(rtype)


@router.delete("/{type_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_relationship_type(type_id: uuid.UUID, ctx: Editor, db: DbSession) -> None:
    rtype = await get_type_in_world(db, ctx.world.id, type_id)
    if rtype is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Relationship type not found")
    if rtype.is_builtin:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Built-in relationship types cannot be deleted"
        )
    in_use = await db.scalar(
        select(func.count())
        .select_from(Relationship)
        .where(Relationship.relationship_type_id == type_id)
    )
    if in_use:
        relationships = counted(in_use, "relationship still uses", "relationships still use")
        raise HTTPException(status.HTTP_409_CONFLICT, f"{relationships} this type")
    await db.delete(rtype)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "The type came into use concurrently"
        ) from None
