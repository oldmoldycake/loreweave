from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.deps import DbSession, WorldContext, require_world_access
from app.models import RelationshipType
from app.schemas.relationship_type import RelationshipTypeCreate, RelationshipTypeOut
from app.services import relationship_types as svc

router = APIRouter(
    prefix="/worlds/{world_id}/relationships/types", tags=["relationships"]
)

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
