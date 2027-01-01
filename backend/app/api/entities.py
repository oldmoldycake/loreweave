import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.deps import CurrentUser, DbSession, WorldContext, require_world_access
from app.models import Entity
from app.schemas.entity import EntityCreate, EntityListPage, EntityOut, EntityUpdate
from app.services import calendar_store, dates, entity_versions, wikilinks
from app.services import entities as svc
from app.services import fields as fields_svc
from app.services import media as media_svc
from app.services.tags import normalize_tag_filters
from app.services.worlds import lock_world

router = APIRouter(prefix="/worlds/{world_id}/entities", tags=["entities"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]
Editor = Annotated[WorldContext, Depends(require_world_access("editor"))]


def entity_out(
    entity: Entity,
    role: str,
    allowed_field_ids: set[str],
    portrait_media_id: uuid.UUID | None = None,
) -> EntityOut:
    """Shared response shaping (also used by Task 2's duplicate endpoint):
    viewers never see dev notes; orphaned custom-field keys are stripped.
    `portrait_media_id` defaults to None — correct as-is for a just-created
    entity, which cannot have media yet."""
    out = EntityOut.model_validate(entity)
    out.slug_outdated = not svc.slug_fits(entity.slug, entity.name)
    out.custom_fields = fields_svc.strip_orphans(out.custom_fields, allowed_field_ids)
    out.portrait_media_id = portrait_media_id
    if role == "viewer":  # dev notes are editors-only (non-canon, private)
        out.dev_notes = ""
    return out


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_entity(
    payload: EntityCreate, ctx: Editor, user: CurrentUser, db: DbSession
) -> EntityOut:
    date_values = payload.model_dump(include=set(dates.DATE_FIELDS), exclude_none=True)
    await lock_world(db, ctx.world.id, in_turn=True)  # first, as in update_entity
    calendar = await calendar_store.lock_for_dates(db, ctx.world.id, user, date_values)
    if await svc.get_type_in_world(db, ctx.world.id, payload.entity_type_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown entity type")
    try:
        values = await fields_svc.validate_custom_fields(
            db,
            ctx.world.id,
            payload.entity_type_id,
            payload.custom_fields,
            enforce_required=True,
        )
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None

    calendar_store.require_valid_dates(calendar, date_values)

    entity = Entity(
        world_id=ctx.world.id,
        entity_type_id=payload.entity_type_id,
        name=payload.name,
        summary=payload.summary,
        body=payload.body,
        dev_notes=payload.dev_notes,
        custom_fields={k: v for k, v in values.items() if v is not None},
        hidden_from_public=payload.hidden_from_public,
        **date_values,
    )
    try:
        await svc.insert_with_unique_slug(db, entity, world_id=ctx.world.id, name=payload.name)
    except svc.SlugAllocationError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Could not allocate a unique slug — try again"
        ) from None
    await wikilinks.rebuild_mentions(db, entity)
    await wikilinks.adopt_unresolved_mentions(db, entity)
    entity_versions.keep_first(db, entity, user.id)
    await db.commit()
    await db.refresh(entity)
    by_type = await fields_svc.field_ids_by_type(db, ctx.world.id)
    return entity_out(entity, ctx.role, by_type.get(entity.entity_type_id, set()))


@router.get("")
async def list_entities(
    ctx: Viewer,
    db: DbSession,
    type_key: Annotated[str | None, Query(alias="type")] = None,
    tag: Annotated[list[str] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    sort: Annotated[svc.EntitySort, Query()] = "name",
) -> EntityListPage:
    try:
        tag_names = normalize_tag_filters(tag or [])
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    pairs, total = await svc.list_entities(
        db,
        ctx.world.id,
        type_key=type_key,
        tag_names=tag_names,
        limit=limit,
        offset=offset,
        sort=sort,
    )
    by_type = await fields_svc.field_ids_by_type(db, ctx.world.id)
    return EntityListPage(
        items=[
            entity_out(e, ctx.role, by_type.get(e.entity_type_id, set()), portrait_id)
            for e, portrait_id in pairs
        ],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{entity_id}")
async def get_entity(entity_id: uuid.UUID, ctx: Viewer, db: DbSession) -> EntityOut:
    entity = await svc.get_entity_in_world(db, ctx.world.id, entity_id)
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    by_type = await fields_svc.field_ids_by_type(db, ctx.world.id)
    portrait_id = await svc.get_portrait_media_id(db, entity.id)
    return entity_out(entity, ctx.role, by_type.get(entity.entity_type_id, set()), portrait_id)


@router.patch("/{entity_id}")
async def update_entity(
    entity_id: uuid.UUID, payload: EntityUpdate, ctx: Editor, user: CurrentUser, db: DbSession
) -> EntityOut:
    changes = payload.model_dump(exclude_unset=True)
    if "name" in changes:
        # First: lock_for_dates has a weaker lock on the world, and two renames
        # that both had that one would wait for each other here.
        await lock_world(db, ctx.world.id, in_turn=True)
    calendar = await calendar_store.lock_for_dates(db, ctx.world.id, user, changes)
    entity = await svc.get_entity_in_world(db, ctx.world.id, entity_id, lock="exclusive")
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    before = entity_versions.snapshot(entity)
    calendar_store.require_valid_dates(calendar, changes, entity)
    if "entity_type_id" in changes and (
        await svc.get_type_in_world(db, ctx.world.id, changes["entity_type_id"]) is None
    ):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown entity type")

    field_updates = changes.pop("custom_fields", None)
    if field_updates is not None:
        # Validated against the (possibly just-changed) type; provided values
        # only — required-ness is a CREATE-time rule.
        target_type = changes.get("entity_type_id", entity.entity_type_id)
        try:
            validated = await fields_svc.validate_custom_fields(
                db, ctx.world.id, target_type, field_updates
            )
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
        entity.custom_fields = fields_svc.merge_custom_fields(entity.custom_fields, validated)

    renamed = "name" in changes and changes["name"] != entity.name
    body_changed = "body" in changes and changes["body"] != entity.body
    type_changed = (
        "entity_type_id" in changes and changes["entity_type_id"] != entity.entity_type_id
    )
    was_visible = renamed and await svc.is_visible(db, entity)
    for field, value in changes.items():
        setattr(entity, field, value)
    by_type = await fields_svc.field_ids_by_type(db, ctx.world.id) if type_changed else None
    if type_changed:
        # The old type's values are no longer merely hidden by strip_orphans
        # on read — genuinely drop them so flipping the type back doesn't
        # resurrect stale data.
        entity.custom_fields = fields_svc.strip_orphans(
            entity.custom_fields, by_type.get(entity.entity_type_id, set())
        )
    if body_changed:
        await wikilinks.rebuild_mentions(db, entity)
    if renamed:
        # Stale links first (they may now be unresolved), then adoption —
        # a source that said [[NewName]] before the rename gets claimed here.
        await wikilinks.redrive_backlink_sources(db, entity)
        await wikilinks.adopt_unresolved_mentions(db, entity)
    await entity_versions.keep_changes(db, [(entity, before)], user.id)
    if renamed and not was_visible:
        await _update_slug(db, entity)
    await db.commit()
    await db.refresh(entity)
    if by_type is None:
        by_type = await fields_svc.field_ids_by_type(db, ctx.world.id)
    portrait_id = await svc.get_portrait_media_id(db, entity.id)
    return entity_out(entity, ctx.role, by_type.get(entity.entity_type_id, set()), portrait_id)


@router.post("/{entity_id}/slug")
async def update_entity_slug(entity_id: uuid.UUID, ctx: Editor, db: DbSession) -> EntityOut:
    """Gives the entity the public address that fits its name. Links to the old
    one stop working. If it still fits, nothing changes."""
    await lock_world(db, ctx.world.id, in_turn=True)
    entity = await svc.get_entity_in_world(db, ctx.world.id, entity_id, lock="exclusive")
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    await _update_slug(db, entity)
    await db.commit()
    by_type = await fields_svc.field_ids_by_type(db, ctx.world.id)
    portrait_id = await svc.get_portrait_media_id(db, entity.id)
    return entity_out(entity, ctx.role, by_type.get(entity.entity_type_id, set()), portrait_id)


async def _update_slug(db: DbSession, entity: Entity) -> None:
    try:
        await svc.update_slug(db, entity)
    except svc.SlugAllocationError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Could not allocate a unique slug — try again"
        ) from None


@router.delete("/{entity_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_entity(entity_id: uuid.UUID, ctx: Editor, db: DbSession) -> None:
    await lock_world(db, ctx.world.id, in_turn=True)
    # Locked before its tags are deleted, the order in which a change to them
    # takes the two: the other way round they could wait for each other.
    entity = await svc.get_entity_in_world(db, ctx.world.id, entity_id, lock="exclusive")
    if entity is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entity not found")
    # Collect object keys BEFORE the delete: Media.entity_id cascades, so once
    # the entity is gone the rows that named these objects are gone too and
    # nothing could ever identify them in the bucket again.
    keys = await media_svc.media_object_keys_for_entity(db, entity.id)
    await wikilinks.unresolve_inbound_mentions(db, entity)
    await db.delete(entity)
    await db.commit()
    await media_svc.delete_objects(keys)
