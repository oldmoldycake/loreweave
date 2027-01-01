"""Makes a new world out of an exported one (see world_export.py).

The file comes from a user, so nothing in it is taken on trust: not the sizes
it claims, not its images, not its ids. Either all of it is imported or none."""

import functools
import uuid
import zipfile
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from typing import Any, BinaryIO

import anyio
import anyio.to_thread
import structlog
from sqlalchemy import insert
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.models import (
    Calendar,
    Entity,
    EntityTag,
    EntityType,
    FieldDefinition,
    MapFeature,
    MapFeatureGroup,
    Media,
    Relationship,
    RelationshipTag,
    RelationshipType,
    Tag,
    User,
    World,
    WorldMap,
    WorldMember,
)
from app.schemas.calendar import MonthIn
from app.services import calendar_store, storage, wikilinks
from app.services import dates as dates_svc
from app.services import entities as entities_svc
from app.services import fields as fields_svc
from app.services import media as media_svc
from app.services import world_maps as maps_svc
from app.services import worlds as worlds_svc
from app.services.calendars import CalendarDateError, CalendarDef
from app.services.jobs import EnqueueFn
from app.services.tags import normalize_tag_name
from app.services.world_export import DATA_FILE

log = structlog.get_logger()

# Unpacked. About fifteen million words; it's held in memory.
MAX_DATA_BYTES = 100 * 1024 * 1024

# How much of a zip is read in one go. Its list of contents has to fit, which
# leaves room for some 80,000 images.
_MAX_READ_BYTES = 8 * 1024 * 1024
_CHUNK_BYTES = 1024 * 1024


class WorldFileError(ValueError):
    """Why the file can't be imported, worded for the person importing it."""


class _BoundedReads:
    """ZipFile loads a zip's list of contents in one read, of whatever size the
    zip says. Without this, a crafted one could use up the server's memory."""

    def __init__(self, file: BinaryIO) -> None:
        self._file = file
        self.seek, self.tell, self.seekable = file.seek, file.tell, file.seekable

    def read(self, size: int = -1) -> bytes:
        data = self._file.read(size if 0 <= size <= _MAX_READ_BYTES else _MAX_READ_BYTES + 1)
        if len(data) > _MAX_READ_BYTES:
            raise zipfile.BadZipFile("Too much to read at once")
        return data


def open_archive(file: BinaryIO) -> zipfile.ZipFile:
    try:
        return zipfile.ZipFile(_BoundedReads(file))
    except Exception as exc:  # damaged zips fail in many ways, not just BadZipFile
        raise WorldFileError("This isn't a world exported from Loreweave") from exc


def read_data(archive: zipfile.ZipFile) -> bytes:
    if DATA_FILE not in archive.namelist():
        raise WorldFileError("This isn't a world exported from Loreweave")
    return _read(archive, DATA_FILE, MAX_DATA_BYTES)


def _read(archive: zipfile.ZipFile, name: str, max_bytes: int) -> bytes:
    # ZipFile stops at file_size, so what's checked here is what's read.
    if archive.getinfo(name).file_size > max_bytes:
        raise WorldFileError(f"{name} is too large")
    try:
        with archive.open(name) as entry:
            return b"".join(iter(lambda: entry.read(_CHUNK_BYTES), b""))
    except Exception as exc:
        raise WorldFileError(f"{name} is damaged") from exc


def check_images(payload: Any, archive: zipfile.ZipFile, max_total_bytes: int) -> None:
    """Every image named in `payload` (a WorldFile) is there, and they fit."""
    names = payload.image_files()
    if len(set(names)) != len(names):
        # Or a small file could name one image a thousand times.
        raise WorldFileError("The file names the same image twice")
    missing = set(names) - set(archive.namelist())
    if missing:
        raise WorldFileError(f"{min(missing)} is missing from the file")
    if sum(archive.getinfo(name).file_size for name in names) > max_total_bytes:
        raise WorldFileError("The images in this file add up to more than this server accepts")


@dataclass
class _Image:
    object_key: str
    content_type: str
    size_bytes: int
    width: int
    height: int


class _NewIds(dict[uuid.UUID, uuid.UUID]):
    """The file's ids of one kind of thing → the ones they get here."""

    def __init__(self, what: str, old: Iterable[uuid.UUID] = ()) -> None:
        super().__init__({i: uuid.uuid4() for i in old})
        self.what = what

    def __missing__(self, old: uuid.UUID) -> uuid.UUID:
        raise WorldFileError(f"The file refers to {self.what} that isn't in it")


@dataclass
class _Import:
    world_id: uuid.UUID
    owner_id: uuid.UUID
    images: dict[str, _Image]
    types: _NewIds
    fields: _NewIds
    entities: _NewIds
    relationship_types: _NewIds
    groups: _NewIds
    maps: _NewIds
    media: dict[str, uuid.UUID]
    eras: _NewIds = field(default_factory=lambda: _NewIds("an era"))


async def import_world(
    db: AsyncSession,
    owner: User,
    payload: Any,
    archive: zipfile.ZipFile,
    settings: Settings,
    enqueue: EnqueueFn,
) -> World:
    """`payload` is a WorldFile. Raises WorldFileError. The new world is private
    and has no members but its owner."""
    ctx = _Import(
        world_id=uuid.uuid4(),
        owner_id=owner.id,
        images={},
        types=_NewIds("an entity type", [t.id for t in payload.entity_types]),
        fields=_NewIds("a field", [f.id for t in payload.entity_types for f in t.fields]),
        entities=_NewIds("an entity", [e.id for e in payload.entities]),
        relationship_types=_NewIds(
            "a relationship type", [t.id for t in payload.relationship_types]
        ),
        groups=_NewIds("a map group", [g.id for g in payload.map_groups]),
        maps=_NewIds("a map", [m.id for m in payload.maps]),
        media={image.file: uuid.uuid4() for e in payload.entities for image in e.images},
    )
    await db.commit()  # storing the images takes a while; don't hold a connection
    stored: list[str] = []
    try:
        await _store_images(ctx, payload, archive, settings, stored)
        world = await _create_rows(db, ctx, payload)
        await db.commit()
    except BaseException as exc:
        # Shielded, so that being cancelled doesn't cut the cleaning up short.
        with anyio.CancelScope(shield=True):
            await db.rollback()
            await media_svc.delete_objects(stored)
        if isinstance(exc, DBAPIError) and not exc.connection_invalidated:
            # Something only the database checks: a duplicate, a number or text
            # it can't hold.
            log.warning("world_import_rejected", error=str(exc.orig))
            raise WorldFileError(
                "Loreweave can't store what's in this file. It may be damaged or edited by hand"
            ) from exc
        raise
    await _queue_thumbnails(ctx, payload, enqueue)
    return world


async def _store_images(
    ctx: _Import, payload: Any, archive: zipfile.ZipFile, settings: Settings, stored: list[str]
) -> None:
    """Checks every image like an upload, and stores it. `stored` gets each key
    before it's used, for whoever has to clean up."""
    # Cleaning an upload can make it a few times larger, so what this server
    # stored may be over its own upload limits.
    max_bytes = 4 * max(settings.media_max_bytes, settings.map_max_bytes)
    at_once = anyio.Semaphore(4)

    def check(
        name: str, data: bytes, allowed: dict[str, str]
    ) -> tuple[bytes, str, tuple[int, int]]:
        try:
            data, content_type = media_svc.check_stored_image(data, max_px=settings.map_max_px)
        except ValueError as exc:
            raise WorldFileError(f"{name}: {exc}") from exc
        if content_type not in allowed:
            raise WorldFileError(f"{name}: this kind of image can't be used here")
        return data, content_type, maps_svc.image_dimensions(data)

    async def store(name: str, allowed: dict[str, str], key: Callable[[str], str]) -> None:
        async with at_once:
            data = await anyio.to_thread.run_sync(_read, archive, name, max_bytes)
            data, content_type, size = await media_svc.decode_in_thread(
                data, functools.partial(check, name, data, allowed)
            )
            object_key = key(allowed[content_type])
            stored.append(object_key)
            await storage.put_object(object_key, data, content_type)
        ctx.images[name] = _Image(object_key, content_type, len(data), *size)

    def rev() -> str:
        return uuid.uuid4().hex[:8]

    try:
        async with anyio.create_task_group() as tasks:
            if payload.world.cover is not None:
                tasks.start_soon(
                    store,
                    payload.world.cover,
                    worlds_svc.COVER_ALLOWED_TYPES,
                    lambda ext: worlds_svc.cover_original_key(ctx.world_id, rev(), ext),
                )
            for item in payload.maps:
                if item.file is not None:
                    tasks.start_soon(
                        store,
                        item.file,
                        maps_svc.MAP_ALLOWED_TYPES,
                        lambda ext, map_id=ctx.maps[item.id]: maps_svc.original_key(
                            ctx.world_id, map_id, rev(), ext
                        ),
                    )
            for name, media_id in ctx.media.items():
                tasks.start_soon(
                    store,
                    name,
                    media_svc.ALLOWED_TYPES,
                    lambda ext, media_id=media_id: media_svc.original_key(
                        ctx.world_id, media_id, ext
                    ),
                )
    except BaseExceptionGroup as group:
        raise group.exceptions[0] from None  # the first to fail; it stopped the others


async def _create_rows(db: AsyncSession, ctx: _Import, payload: Any) -> World:
    # Flushed step by step, each one after what its foreign keys point to.
    cover = ctx.images.get(payload.world.cover)
    world = World(
        id=ctx.world_id,
        name=payload.world.name,
        description=payload.world.description,
        mood=payload.world.mood,
        owner_id=ctx.owner_id,
        cover_object_key=cover.object_key if cover else None,
        cover_status="pending" if cover else None,
    )
    await worlds_svc.insert_with_unique_slug(db, world)
    db.add(WorldMember(world_id=world.id, user_id=ctx.owner_id, role="owner"))
    calendar = await _create_calendars(db, ctx, payload.calendars)
    db.add_all(
        EntityType(
            id=ctx.types[item.id],
            world_id=world.id,
            **item.model_dump(include={"key", "name", "icon", "color", "is_builtin", "sort_order"}),
        )
        for item in payload.entity_types
    )
    db.add_all(
        RelationshipType(
            id=ctx.relationship_types[item.id],
            world_id=world.id,
            is_symmetric=not item.is_directional,
            inverse_label=item.inverse_label or item.forward_label,
            **item.model_dump(
                include={"key", "forward_label", "is_directional", "is_builtin", "sort_order"}
            ),
        )
        for item in payload.relationship_types
    )
    db.add_all(
        MapFeatureGroup(
            id=ctx.groups[item.id], world_id=world.id, **item.model_dump(exclude={"id"})
        )
        for item in payload.map_groups
    )
    tags = _create_tags(db, ctx, payload)
    await db.flush()

    await _create_entities(db, ctx, payload, calendar, tags)
    await _create_fields(db, ctx, payload.entity_types)
    await _create_relationships(db, ctx, payload, calendar, tags)
    await _create_maps(db, ctx, payload.maps, calendar)
    await wikilinks.index_new_world(db, world.id)
    return world


async def _create_calendars(db: AsyncSession, ctx: _Import, items: list[Any]) -> CalendarDef:
    """Returns the active one, which all dates are in."""
    active = None
    for item in items:
        calendar = Calendar(
            world_id=ctx.world_id,
            name=item.name,
            is_active=False,
            eras=[],
            months=[],
            weekdays=[],
            leap_rules=[],
        )
        db.add(calendar)
        await db.flush()
        new = {
            "eras": [era.model_copy(update={"id": None}) for era in item.eras],
            "months": [MonthIn(**month.model_dump()) for month in item.months],
        }
        try:
            await calendar_store.replace_definition(db, calendar, item.model_copy(update=new))
        except CalendarDateError as exc:
            raise WorldFileError(f"Calendar “{item.name}”: {exc}") from exc
        ctx.eras.update({old.id: new.id for old, new in zip(item.eras, calendar.eras, strict=True)})
        if item.is_active:
            if active is not None:
                raise WorldFileError("The file has more than one active calendar")
            calendar.is_active = True
            active = calendar_store.load_def(calendar)
    if active is None:
        raise WorldFileError("The file has no active calendar")
    return active


def _create_tags(db: AsyncSession, ctx: _Import, payload: Any) -> dict[str, uuid.UUID]:
    """Name → id, for the names as the file spells them."""
    spellings = set(payload.tags)
    for item in (*payload.entities, *payload.relationships):
        spellings.update(item.tags)
    try:
        names = {spelling: normalize_tag_name(spelling) for spelling in spellings}
    except ValueError as exc:
        raise WorldFileError(str(exc)) from exc
    ids = {name: uuid.uuid4() for name in names.values()}
    db.add_all(Tag(id=i, world_id=ctx.world_id, name=name) for name, i in ids.items())
    return {spelling: ids[name] for spelling, name in names.items()}


def _dates(ctx: _Import, item: Any, calendar: CalendarDef, what: str) -> dict[str, Any]:
    """The item's date columns, checked. Everything that sorts by date relies
    on stored dates being valid."""
    dates = {name: getattr(item, name) for name in dates_svc.DATE_FIELDS}
    for side in ("start_era_id", "end_era_id"):
        if dates[side] is not None:
            dates[side] = ctx.eras[dates[side]]
    problem = dates_svc.validate_dates(calendar, dates)
    if problem is not None:
        raise WorldFileError(f"{what}: {problem}")
    return dates


async def _create_entities(
    db: AsyncSession,
    ctx: _Import,
    payload: Any,
    calendar: CalendarDef,
    tags: dict[str, uuid.UUID],
) -> None:
    fields = {t.id: {str(f.id): f for f in t.fields} for t in payload.entity_types}
    # The slug of a hidden entity follows its name, as in update_entity. The
    # others keep theirs: the file doesn't say whether visitors could see them,
    # and then links to them have to work in the new place too.
    outdated = [
        item
        for item in payload.entities
        if item.hidden_from_public and not entities_svc.slug_fits(item.slug, item.name)
    ]
    new_slugs = entities_svc.free_slugs(
        [item.name for item in outdated], [item.slug for item in payload.entities]
    )
    slugs = dict(zip([item.id for item in outdated], new_slugs, strict=True))
    db.add_all(
        Entity(
            id=ctx.entities[item.id],
            world_id=ctx.world_id,
            entity_type_id=ctx.types[item.entity_type_id],
            slug=slugs.get(item.id, item.slug),
            custom_fields=_field_values(ctx, item, fields[item.entity_type_id]),
            **_dates(ctx, item, calendar, item.name),
            **item.model_dump(
                include={
                    *("name", "summary", "body", "dev_notes", "hidden_from_public"),
                    *("created_at", "updated_at"),
                }
            ),
        )
        for item in payload.entities
    )
    await db.flush()
    tagged = [
        {"entity_id": ctx.entities[item.id], "tag_id": tag_id}
        for item in payload.entities
        for tag_id in {tags[name] for name in item.tags}
    ]
    if tagged:
        await db.execute(insert(EntityTag), tagged)
    for item in payload.entities:
        for image in item.images:
            stored = ctx.images[image.file]
            db.add(
                Media(
                    id=ctx.media[image.file],
                    world_id=ctx.world_id,
                    entity_id=ctx.entities[item.id],
                    uploader_id=ctx.owner_id,
                    content_type=stored.content_type,
                    size_bytes=stored.size_bytes,
                    object_key=stored.object_key,
                    **image.model_dump(exclude={"file"}),
                )
            )
    await db.flush()


def _field_values(ctx: _Import, entity: Any, fields: dict[str, Any]) -> dict[str, Any]:
    values = {}
    for old_id, value in entity.custom_fields.items():
        definition = fields.get(old_id)
        if definition is None:
            raise WorldFileError(f"{entity.name} has a value for a field that isn't in the file")
        try:
            fields_svc.check_value_shape(definition.field_type, definition.label, value)
        except ValueError as exc:
            raise WorldFileError(f"{entity.name}: {exc}") from exc
        if definition.field_type == "reference":
            value = _reference(ctx.entities, value)
            if value is None:
                continue
        values[str(ctx.fields[definition.id])] = value
    return values


def _reference(ids: _NewIds, old: Any) -> str | None:
    """None if it refers to something that was deleted, which leaves such ids
    behind in custom fields."""
    new = ids.get(uuid.UUID(str(old)))
    return str(new) if new else None


async def _create_fields(db: AsyncSession, ctx: _Import, types: list[Any]) -> None:
    for etype in types:
        for item in etype.fields:
            config = dict(item.config)
            try:
                if item.field_type == "reference":
                    for key, ids in (
                        ("target_entity_type_id", ctx.types),
                        ("default", ctx.entities),
                    ):
                        if config.get(key) is not None:
                            config[key] = _reference(ids, config[key])
                config = await fields_svc.validate_field_config(
                    db, ctx.world_id, item.field_type, config
                )
            except ValueError as exc:
                raise WorldFileError(f"Field “{item.label}”: {exc}") from exc
            db.add(
                FieldDefinition(
                    id=ctx.fields[item.id],
                    world_id=ctx.world_id,
                    entity_type_id=ctx.types[etype.id],
                    config=config,
                    **item.model_dump(
                        include={"key", "label", "field_type", "required", "sort_order"}
                    ),
                )
            )
    await db.flush()


async def _create_relationships(
    db: AsyncSession,
    ctx: _Import,
    payload: Any,
    calendar: CalendarDef,
    tags: dict[str, uuid.UUID],
) -> None:
    directional = {t.id: t.is_directional for t in payload.relationship_types}
    tagged = []
    for item in payload.relationships:
        type_id = ctx.relationship_types[item.relationship_type_id]
        ends = ctx.entities[item.source_entity_id], ctx.entities[item.target_entity_id]
        if not directional[item.relationship_type_id]:
            # Symmetric ones are stored lower id first, and the ids are new.
            ends = min(ends), max(ends)
        row = Relationship(
            id=uuid.uuid4(),
            world_id=ctx.world_id,
            relationship_type_id=type_id,
            source_entity_id=ends[0],
            target_entity_id=ends[1],
            **_dates(ctx, item, calendar, "A relationship"),
            **item.model_dump(include={"note", "weight", "created_at", "updated_at"}),
        )
        db.add(row)
        tagged += [
            {"relationship_id": row.id, "tag_id": tag_id}
            for tag_id in {tags[name] for name in item.tags}
        ]
    await db.flush()
    if tagged:
        await db.execute(insert(RelationshipTag), tagged)


async def _create_maps(
    db: AsyncSession, ctx: _Import, items: list[Any], calendar: CalendarDef
) -> None:
    for item in items:
        # Without its image, it looks like one that couldn't be processed.
        image = ctx.images.get(item.file) or _Image(
            maps_svc.original_key(ctx.world_id, ctx.maps[item.id], "lost", "png"),
            "image/png",
            0,
            item.width,
            item.height,
        )
        db.add(
            WorldMap(
                id=ctx.maps[item.id],
                world_id=ctx.world_id,
                uploader_id=ctx.owner_id,
                image_status="pending" if item.file is not None else "failed",
                **vars(image),
                **item.model_dump(include={"name", "sort_order", "filename", "created_at"}),
            )
        )
    await db.flush()  # features can lead to any other map
    for item in items:
        for feature in item.features:
            db.add(
                MapFeature(
                    map_id=ctx.maps[item.id],
                    group_id=ctx.groups[feature.group_id] if feature.group_id else None,
                    entity_id=ctx.entities[feature.entity_id] if feature.entity_id else None,
                    target_map_id=ctx.maps[feature.target_map_id]
                    if feature.target_map_id
                    else None,
                    **_dates(ctx, feature, calendar, f"Map “{item.name}”"),
                    **feature.model_dump(
                        include={
                            *("kind", "label", "geometry", "style", "sort_order"),
                            *("hidden_from_public", "created_at", "updated_at"),
                        }
                    ),
                )
            )
    await db.flush()


async def _queue_thumbnails(ctx: _Import, payload: Any, enqueue: EnqueueFn) -> None:
    jobs = [("process_map_image", ctx.maps[m.id]) for m in payload.maps if m.file is not None]
    jobs += [("generate_thumbnail", media_id) for media_id in ctx.media.values()]
    if payload.world.cover is not None:
        jobs.insert(0, ("process_cover_image", ctx.world_id))
    for name, row_id in jobs:
        if not await enqueue(name, str(row_id)):
            # No use trying the rest. The worker looks for images that are
            # still waiting, and picks them up (rescue_stuck_images).
            log.warning("world_import_enqueue_failed", world_id=str(ctx.world_id))
            return
