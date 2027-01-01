"""Writes a world to one zip file: world.json (app/schemas/world_file.py says
what's in it) and the images as they were uploaded. Thumbnails are left out,
an import makes new ones. So are the members: they belong to this server.

It holds hidden entities and dev notes too, so it's for a world's owner only."""

import functools
import json
import uuid
import zipfile
from collections.abc import AsyncIterator, Iterable
from contextlib import aclosing
from datetime import UTC, datetime
from typing import Any

import anyio.to_thread
import structlog
from botocore.exceptions import ClientError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import lazyload

from app.models import (
    Calendar,
    Entity,
    EntityType,
    FieldDefinition,
    MapFeature,
    MapFeatureGroup,
    Media,
    Relationship,
    RelationshipType,
    Tag,
    World,
    WorldMap,
)
from app.services import calendar_store, storage
from app.services.dates import DATE_FIELDS
from app.services.fields import strip_orphans
from app.services.slugs import slugify_key

log = structlog.get_logger()

FORMAT = "loreweave-world"
# Raise it when an older Loreweave would misread the file or lose part of it,
# and keep importing the versions before.
VERSION = 2

DATA_FILE = "world.json"


async def export_world(db: AsyncSession, world: World) -> AsyncIterator[bytes]:
    """The zip, in pieces. Whatever goes wrong at the start (the database, or
    storage being down) is raised here, while the response can still say so."""
    await calendar_store.get_active_calendar(db, world.id)  # makes one if there's none
    await db.commit()
    # All queries see the same moment. Otherwise an entity added in between
    # could be missing while its relationships are there.
    await db.connection(execution_options={"isolation_level": "REPEATABLE READ"})
    data, images = await _read_world(db, world)
    await db.commit()  # don't hold a connection for as long as the download takes

    pieces = _write_zip(data, images)
    first = await anext(pieces)

    async def _all() -> AsyncIterator[bytes]:
        async with aclosing(pieces):
            yield first
            async for piece in pieces:
                yield piece

    return _all()


def _pick(row: Any, *names: str) -> dict[str, Any]:
    return {name: getattr(row, name) for name in names}


async def _read_world(
    db: AsyncSession, world: World
) -> tuple[dict[str, Any], list[tuple[str, str]]]:
    """(what goes into world.json, [(name in the zip, storage key)])"""
    await db.refresh(world)
    images: list[tuple[str, str]] = []

    def add_image(name: str, object_key: str) -> str:
        images.append((f"{name}.{object_key.rsplit('.', 1)[-1]}", object_key))
        return images[-1][0]

    async def rows(model: Any, *order: Any) -> list[Any]:
        query = select(model).where(model.world_id == world.id).order_by(*order, model.id)
        return list((await db.scalars(query)).all())

    fields = await rows(FieldDefinition, FieldDefinition.sort_order)
    media: dict[uuid.UUID, list[Media]] = {}
    for row in await rows(Media, Media.sort_order, Media.created_at):
        media.setdefault(row.entity_id, []).append(row)

    field_ids: dict[uuid.UUID, set[str]] = {}
    for definition in fields:
        field_ids.setdefault(definition.entity_type_id, set()).add(str(definition.id))

    def entity_out(entity: Entity) -> dict[str, Any]:
        own_fields = field_ids.get(entity.entity_type_id, set())
        return {
            **_pick(entity, "id", "entity_type_id", "name", "slug", "summary", "body"),
            **_pick(entity, "dev_notes", "hidden_from_public", *DATE_FIELDS),
            "custom_fields": strip_orphans(entity.custom_fields, own_fields),
            "tags": [tag.name for tag in entity.tags],
            "images": [
                {
                    "file": add_image(f"entities/{entity.slug}/{number}", image.object_key),
                    **_pick(image, "filename", "media_role", "sort_order", "created_at"),
                }
                for number, image in enumerate(media.get(entity.id, []), start=1)
            ],
            **_pick(entity, "created_at", "updated_at"),
        }

    features: dict[uuid.UUID, list[MapFeature]] = {}
    for row in await db.scalars(
        select(MapFeature)
        .join(WorldMap, WorldMap.id == MapFeature.map_id)
        .where(WorldMap.world_id == world.id)
        .order_by(MapFeature.sort_order, MapFeature.created_at, MapFeature.id)
    ):
        features.setdefault(row.map_id, []).append(row)

    relationships = await db.scalars(
        select(Relationship)
        .where(Relationship.world_id == world.id)
        .options(lazyload(Relationship.source), lazyload(Relationship.target))
        .order_by(Relationship.created_at, Relationship.id)
    )

    data = {
        "format": FORMAT,
        "version": VERSION,
        "exported_at": datetime.now(UTC),
        "world": {
            **_pick(world, "name", "description", "mood"),
            "cover": add_image("cover", world.cover_object_key) if world.cover_object_key else None,
        },
        "calendars": [_calendar_out(calendar) for calendar in await rows(Calendar, Calendar.name)],
        "entity_types": [
            {
                **_pick(etype, "id", "key", "name", "icon", "color", "is_builtin", "sort_order"),
                "fields": [
                    _pick(f, "id", "key", "label", "field_type", "config", "required", "sort_order")
                    for f in fields
                    if f.entity_type_id == etype.id
                ],
            }
            for etype in await rows(EntityType, EntityType.sort_order)
        ],
        "tags": [tag.name for tag in await rows(Tag, Tag.name)],
        "entities": [entity_out(entity) for entity in await rows(Entity, Entity.created_at)],
        "relationship_types": [
            _pick(
                rtype,
                *("id", "key", "forward_label", "inverse_label", "is_directional"),
                *("is_builtin", "sort_order"),
            )
            for rtype in await rows(RelationshipType, RelationshipType.sort_order)
        ],
        "relationships": [
            {
                **_pick(row, "relationship_type_id", "source_entity_id", "target_entity_id"),
                **_pick(row, *DATE_FIELDS, "note", "weight"),
                "tags": [tag.name for tag in row.tags],
                **_pick(row, "created_at", "updated_at"),
            }
            for row in relationships
        ],
        "map_groups": [
            _pick(
                group,
                *("id", "name", "color", "fill", "sort_order", "hidden_from_public"),
                *("created_at", "updated_at"),
            )
            for group in await rows(MapFeatureGroup, MapFeatureGroup.sort_order)
        ],
        "maps": [
            {
                **_pick(row, "id", "name", "sort_order", "filename", "width", "height"),
                "file": add_image(f"maps/{number}-{slugify_key(row.name, 'map')}", row.object_key),
                "features": [
                    _pick(
                        feature,
                        *("kind", "group_id", "entity_id", "target_map_id", "label", "geometry"),
                        *("style", "sort_order", "hidden_from_public", *DATE_FIELDS),
                        *("created_at", "updated_at"),
                    )
                    for feature in features.get(row.id, [])
                ],
                "created_at": row.created_at,
            }
            for number, row in enumerate(
                await rows(WorldMap, WorldMap.sort_order, WorldMap.created_at), start=1
            )
        ],
    }
    return data, images


def _calendar_out(calendar: Calendar) -> dict[str, Any]:
    definition = calendar_store.load_def(calendar)
    return {
        **_pick(calendar, "name", "description", "anchor_day_offset", "epoch_weekday"),
        "is_active": calendar.is_active,
        "eras": [
            _pick(era, "id", "name", "abbreviation", "year_count", "counts_backward")
            for era in calendar.eras
        ],
        "months": [
            _pick(month, "name", "day_count", "is_intercalary") for month in calendar.months
        ],
        "weekdays": [weekday.name for weekday in calendar.weekdays],
        "leap_rules": [
            {
                "every_n_years": rule.every_n_years,
                "month_index": rule.month_position,
                "day_delta": rule.day_delta,
            }
            for rule in definition.leap_rules
        ],
    }


class _Outbox:
    """What ZipFile writes to. Holds the bytes until they're sent."""

    def __init__(self) -> None:
        self._parts: list[bytes] = []

    def write(self, data: bytes) -> int:
        self._parts.append(bytes(data))
        return len(data)

    def flush(self) -> None:
        pass

    def take(self) -> bytes:
        data = b"".join(self._parts)
        self._parts.clear()
        return data


def _entry(name: str, compression: int) -> zipfile.ZipInfo:
    entry = zipfile.ZipInfo(name, datetime.now(UTC).timetuple()[:6])
    entry.compress_type = compression
    return entry


async def _write_zip(data: dict[str, Any], images: list[tuple[str, str]]) -> AsyncIterator[bytes]:
    out = _Outbox()
    lost: set[str] = set()
    with zipfile.ZipFile(out, "w") as archive:
        for name, object_key in images:
            try:
                stream, _ = await storage.open_object_stream(object_key)
            except ClientError as exc:
                if not storage.is_missing(exc):
                    raise
                # Already gone from the world as well. No reason to refuse the rest.
                log.warning("world_export_image_missing", key=object_key)
                lost.add(name)
                continue
            async with aclosing(stream):
                # Images are compressed as they are.
                with archive.open(_entry(name, zipfile.ZIP_STORED), "w") as entry:
                    async for chunk in stream:
                        entry.write(chunk)
                        yield out.take()
        _drop_images(data, lost)
        await anyio.to_thread.run_sync(
            functools.partial(
                archive.writestr, _entry(DATA_FILE, zipfile.ZIP_DEFLATED), _to_json(data)
            )
        )
        yield out.take()
    yield out.take()


def _drop_images(data: dict[str, Any], lost: Iterable[str]) -> None:
    if data["world"]["cover"] in lost:
        data["world"]["cover"] = None
    for world_map in data["maps"]:
        if world_map["file"] in lost:
            world_map["file"] = None
    for entity in data["entities"]:
        entity["images"] = [image for image in entity["images"] if image["file"] not in lost]


def _to_json(data: dict[str, Any]) -> str:
    def plain(value: Any) -> str:
        return value.isoformat() if isinstance(value, datetime) else str(value)

    return json.dumps(data, ensure_ascii=False, default=plain)
