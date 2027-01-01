import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select

from app.api.entities import entity_out
from app.deps import CurrentUser, DbSession, WorldContext, require_world_access
from app.models import Entity, EntityType, FieldDefinition
from app.schemas.entity import EntityOut, EntityTypeOut
from app.services import calendar_store, dates, entity_versions, wikilinks
from app.services import entities as entities_svc
from app.services import fields as fields_svc
from app.services.entities import get_entity_in_world, get_type_in_world
from app.services.entity_types import next_type_sort_order, unique_entity_type_key
from app.services.worlds import lock_world

router = APIRouter(prefix="/worlds/{world_id}", tags=["templates"])

Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]


def _copy_name(name: str, cap: int) -> str:
    suffix = " (copy)"
    return name[: cap - len(suffix)] + suffix


@router.post("/entities/{entity_id}/duplicate", status_code=status.HTTP_201_CREATED)
async def duplicate_entity(
    entity_id: uuid.UUID, ctx: Editor, user: CurrentUser, db: DbSession
) -> EntityOut:
    """Use an entity as a template: copies content, custom-field values and
    tags — never relationships (a copy has its own social life) or history."""
    await lock_world(db, ctx.world.id, in_turn=True)  # first, as in update_entity
    original = await get_entity_in_world(db, ctx.world.id, entity_id)
    if original is not None and (original.start_era_id or original.end_era_id):
        # Copying dates is saving them, so they must be the active calendar's.
        await calendar_store.lock_calendars(db, ctx.world.id, user)
        original = await db.get(Entity, entity_id, populate_existing=True)
    if original is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    name = _copy_name(original.name, 200)
    clone = Entity(
        world_id=ctx.world.id,
        entity_type_id=original.entity_type_id,
        name=name,
        summary=original.summary,
        body=original.body,
        dev_notes=original.dev_notes,
        # A copy of a hidden entity is hidden: inheriting the default False
        # would publish the original's prose on a published world.
        hidden_from_public=original.hidden_from_public,
        # Copied verbatim, orphans included — reads strip them anyway.
        custom_fields=dict(original.custom_fields),
        # Dates travel with the copy, or it vanishes from the timeline.
        **{field: getattr(original, field) for field in dates.DATE_FIELDS},
    )
    clone.tags = list(original.tags)
    try:
        await entities_svc.insert_with_unique_slug(db, clone, world_id=ctx.world.id, name=name)
    except entities_svc.SlugAllocationError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Could not allocate a unique slug — try again"
        ) from None
    # A duplicate is a create: index its prose and adopt matching unresolved.
    await wikilinks.rebuild_mentions(db, clone)
    await wikilinks.adopt_unresolved_mentions(db, clone)
    entity_versions.keep_first(db, clone, user.id)
    await db.commit()
    await db.refresh(clone)
    by_type = await fields_svc.field_ids_by_type(db, ctx.world.id)
    return entity_out(clone, ctx.role, by_type.get(clone.entity_type_id, set()))


@router.post("/entities/types/{type_id}/duplicate", status_code=status.HTTP_201_CREATED)
async def duplicate_entity_type(type_id: uuid.UUID, ctx: Editor, db: DbSession) -> EntityTypeOut:
    """Copy a type and all its field definitions; the copy is never builtin."""
    original = await get_type_in_world(db, ctx.world.id, type_id)
    if original is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity type not found")
    name = _copy_name(original.name, 100)
    clone = EntityType(
        world_id=ctx.world.id,
        key=await unique_entity_type_key(db, ctx.world.id, name),
        name=name,
        icon=original.icon,
        color=original.color,
        is_builtin=False,
        sort_order=await next_type_sort_order(db, ctx.world.id),
    )
    db.add(clone)
    await db.flush()
    definitions = await db.scalars(
        select(FieldDefinition)
        .where(FieldDefinition.entity_type_id == original.id)
        .order_by(FieldDefinition.sort_order, FieldDefinition.label)
    )
    for fd in definitions.all():
        db.add(
            FieldDefinition(
                world_id=ctx.world.id,
                entity_type_id=clone.id,
                key=fd.key,
                label=fd.label,
                field_type=fd.field_type,
                config=dict(fd.config),
                required=fd.required,
                sort_order=fd.sort_order,
            )
        )
    await db.commit()
    await db.refresh(clone)
    return EntityTypeOut.model_validate(clone)
