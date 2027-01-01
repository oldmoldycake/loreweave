from typing import Annotated, assert_never

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.deps import CurrentUser, DbSession, WorldContext, require_world_access
from app.models import FieldDefinition, Relationship
from app.schemas.batch import (
    BatchAddRelationship,
    BatchAddTags,
    BatchOperation,
    BatchRemoveTags,
    BatchResult,
    BatchSetField,
    BatchSetHiddenFromPublic,
)
from app.services import batch as svc
from app.services import entity_versions
from app.services.fields import validate_custom_fields
from app.services.relationships import canonical_pair, get_type_in_world
from app.services.tags import get_or_create_tags, normalize_tag_name

router = APIRouter(prefix="/worlds/{world_id}/entities/batch", tags=["batch"])

Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]


@router.post("")
async def batch_update_entities(
    payload: BatchOperation, ctx: Editor, user: CurrentUser, db: DbSession
) -> BatchResult:
    """One transaction, all-or-nothing: the session commits exactly once at
    the end; any error before that leaves the batch unapplied."""
    try:
        # Locked where tags or field values are read and then written back, so
        # that nobody else's change comes between. The other operations don't
        # write back anything they have read.
        entities = await svc.load_entities_in_world(
            db,
            ctx.world.id,
            payload.entity_ids,
            lock=isinstance(payload, BatchSetField | BatchAddTags | BatchRemoveTags),
        )
    except LookupError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found") from None

    skipped = 0
    if isinstance(payload, BatchAddTags):
        try:
            tags = await get_or_create_tags(db, ctx.world.id, payload.tags)
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
        for entity in entities:
            svc.merge_tags(entity, tags)

    elif isinstance(payload, BatchRemoveTags):
        try:
            names = {normalize_tag_name(n) for n in payload.tags}
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
        for entity in entities:
            svc.remove_tags(entity, names)

    elif isinstance(payload, BatchSetField):
        definition = await db.scalar(
            select(FieldDefinition).where(
                FieldDefinition.id == payload.field_definition_id,
                FieldDefinition.world_id == ctx.world.id,
            )
        )
        if definition is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown field definition")
        if any(e.entity_type_id != definition.entity_type_id for e in entities):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "All selected entities must be of the field's entity type",
            )
        key = str(definition.id)
        try:
            # PATCH semantics: no required check; null clears the key.
            await validate_custom_fields(
                db, ctx.world.id, definition.entity_type_id, {key: payload.value}
            )
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
        before = [entity_versions.snapshot(entity) for entity in entities]
        for entity in entities:
            svc.set_field(entity, key, payload.value)
        await entity_versions.keep_changes(db, zip(entities, before, strict=True), user.id)

    elif isinstance(payload, BatchAddRelationship):
        rtype = await get_type_in_world(db, ctx.world.id, payload.relationship_type_id)
        if rtype is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown relationship type")
        try:
            [target] = await svc.load_entities_in_world(
                db, ctx.world.id, [payload.target_entity_id]
            )
        except LookupError:
            # 422, not 404: mirrors create_relationship's "Unknown entity"
            # for a bad reference (app/api/relationships.py). entity_ids
            # stay 404 — those are the operation's subjects, not references.
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown entity") from None
        existing = await svc.existing_pairs(db, rtype.id, target.id)
        for entity in entities:
            if entity.id == target.id:
                skipped += 1  # an entity cannot relate to itself: skip
                continue
            pair = canonical_pair(rtype, entity.id, target.id)
            if pair in existing:
                skipped += 1  # already linked with this type: skip, not fail
                continue
            db.add(
                Relationship(
                    world_id=ctx.world.id,
                    relationship_type_id=rtype.id,
                    source_entity_id=pair[0],
                    target_entity_id=pair[1],
                )
            )
            existing.add(pair)

    elif isinstance(payload, BatchSetHiddenFromPublic):
        for entity in entities:
            entity.hidden_from_public = payload.value

    else:
        assert_never(payload)

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "The batch collided with a concurrent change"
        ) from None
    return BatchResult(updated=len(entities) - skipped, skipped=skipped)
