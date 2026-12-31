import math
import re
import uuid
from datetime import date
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, FieldDefinition
from app.services.entities import get_type_in_world
from app.services.slugs import slugify_key

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


async def field_ids_by_type(db: AsyncSession, world_id: uuid.UUID) -> dict[uuid.UUID, set[str]]:
    """entity_type_id → its definition ids in JSONB-key form (strings)."""
    rows = await db.execute(
        select(FieldDefinition.entity_type_id, FieldDefinition.id).where(
            FieldDefinition.world_id == world_id
        )
    )
    out: dict[uuid.UUID, set[str]] = {}
    for entity_type_id, field_id in rows.all():
        out.setdefault(entity_type_id, set()).add(str(field_id))
    return out


def strip_orphans(values: dict[str, Any], allowed: set[str]) -> dict[str, Any]:
    """Deleted definitions leave orphaned keys behind; hide them on read
    (storage is never rewritten)."""
    return {k: v for k, v in values.items() if k in allowed}


def merge_custom_fields(current: dict[str, Any], updates: dict[str, Any]) -> dict[str, Any]:
    """PATCH semantics: per-key merge; an explicit null clears that key.
    Returns a fresh dict — JSONB columns must be reassigned, never mutated."""
    merged = dict(current)
    for key, value in updates.items():
        if value is None:
            merged.pop(key, None)
        else:
            merged[key] = value
    return merged


def check_value_shape(field_type: str, label: str, value: Any) -> None:
    """Raise ValueError unless a field of this type could ever have held
    `value`. Stored values may still fail check_field_value: a select's options
    can shrink, and a referenced entity can be deleted."""
    if field_type in ("text", "markdown"):
        if not isinstance(value, str):
            raise ValueError(f"'{label}' must be a string")
    elif field_type == "number":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"'{label}' must be a number")
        # JSON's `1e400` / `NaN` parse to float inf/nan, which asyncpg writes
        # into JSONB as the tokens `Infinity`/`NaN` — Postgres rejects both,
        # and an uncaught DataError is a 500 on user input.
        try:
            finite = math.isfinite(value)
        except OverflowError:  # a whole number with hundreds of digits
            finite = False
        if not finite:
            raise ValueError(f"'{label}' must be a finite number")
    elif field_type == "boolean":
        if not isinstance(value, bool):
            raise ValueError(f"'{label}' must be a boolean")
    elif field_type == "date":
        # Plain ISO YYYY-MM-DD strings; v1.5 retrofits custom calendars.
        if not isinstance(value, str) or not _DATE_RE.match(value):
            raise ValueError(f"'{label}' must be a YYYY-MM-DD date string")
        try:
            date.fromisoformat(value)
        except ValueError:
            raise ValueError(f"'{label}' is not a valid calendar date") from None
    elif field_type == "single_select":
        if not isinstance(value, str):
            raise ValueError(f"'{label}' must be one of its configured options")
    elif field_type == "multi_select":
        if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
            raise ValueError(f"'{label}' must be a list of options")
        if len(set(value)) != len(value):
            raise ValueError(f"'{label}' must be unique values from its configured options")
    elif field_type == "reference":
        try:
            uuid.UUID(str(value))
        except ValueError:
            raise ValueError(f"'{label}' must be an entity id") from None


async def check_field_value(
    db: AsyncSession,
    world_id: uuid.UUID,
    *,
    field_type: str,
    config: dict[str, Any],
    label: str,
    value: Any,
) -> None:
    """Raise ValueError unless `value` fits the field type. Shared by the
    entity write hook and the field-config default check (Task 3)."""
    check_value_shape(field_type, label, value)
    options = config.get("options", [])
    if field_type == "single_select":
        if value not in options:
            raise ValueError(f"'{label}' must be one of its configured options")
    elif field_type == "multi_select":
        if not all(v in options for v in value):
            raise ValueError(f"'{label}' must be unique values from its configured options")
    elif field_type == "reference":
        entity = await db.scalar(
            select(Entity).where(Entity.id == uuid.UUID(str(value)), Entity.world_id == world_id)
        )
        if entity is None:
            raise ValueError(f"'{label}' must reference an entity in this world")
        target_type = config.get("target_entity_type_id")
        if target_type and str(entity.entity_type_id) != target_type:
            raise ValueError(f"'{label}' must reference an entity of the configured type")


async def validate_custom_fields(
    db: AsyncSession,
    world_id: uuid.UUID,
    entity_type_id: uuid.UUID,
    values: dict[str, Any],
    *,
    enforce_required: bool = False,
) -> dict[str, Any]:
    """Validate values (keyed by definition UUID string) against the type's
    definitions. Raises ValueError with a user-facing message.

    `enforce_required` is set on entity CREATE only; PATCH validates provided
    values only. Null values pass through — the caller's merge treats them as
    clears (create simply drops them)."""
    definitions = {
        str(d.id): d
        for d in (
            await db.scalars(
                select(FieldDefinition).where(
                    FieldDefinition.world_id == world_id,
                    FieldDefinition.entity_type_id == entity_type_id,
                )
            )
        ).all()
    }
    for key, value in values.items():
        definition = definitions.get(key)
        if definition is None:
            raise ValueError(f"Unknown field definition: {key}")
        if value is not None:
            await check_field_value(
                db,
                world_id,
                field_type=definition.field_type,
                config=definition.config,
                label=definition.label,
                value=value,
            )
    if enforce_required:
        for key, definition in definitions.items():
            if definition.required and values.get(key) is None:
                raise ValueError(f"'{definition.label}' is required")
    return values


async def unique_field_key(db: AsyncSession, entity_type_id: uuid.UUID, label: str) -> str:
    base = slugify_key(label, "field")[:40]
    taken = set(
        (
            await db.scalars(
                select(FieldDefinition.key).where(
                    FieldDefinition.entity_type_id == entity_type_id,
                    (FieldDefinition.key == base) | (FieldDefinition.key.like(f"{base}-%")),
                )
            )
        ).all()
    )
    if base not in taken:
        return base
    n = 2
    while f"{base}-{n}" in taken:
        n += 1
    return f"{base}-{n}"


async def next_field_sort_order(db: AsyncSession, entity_type_id: uuid.UUID) -> int:
    highest = await db.scalar(
        select(func.max(FieldDefinition.sort_order)).where(
            FieldDefinition.entity_type_id == entity_type_id
        )
    )
    return (highest if highest is not None else -1) + 1


async def get_field_in_world(
    db: AsyncSession,
    world_id: uuid.UUID,
    entity_type_id: uuid.UUID,
    field_id: uuid.UUID,
) -> FieldDefinition | None:
    return await db.scalar(
        select(FieldDefinition).where(
            FieldDefinition.id == field_id,
            FieldDefinition.world_id == world_id,
            FieldDefinition.entity_type_id == entity_type_id,
        )
    )


async def validate_field_config(
    db: AsyncSession, world_id: uuid.UUID, field_type: str, config: dict[str, Any]
) -> dict[str, Any]:
    """Raise ValueError unless `config` fits the field type. Recognized keys:
    `options` (selects), `target_entity_type_id` (reference), `default`
    (any type — a form preset, validated with the same value rules).
    Returns the config (with target id normalized to string form)."""
    allowed_keys = {"default"}
    if field_type in ("single_select", "multi_select"):
        allowed_keys.add("options")
        options = config.get("options")
        if (
            not isinstance(options, list)
            or not options
            or not all(isinstance(o, str) and o.strip() for o in options)
            or len(set(options)) != len(options)
        ):
            raise ValueError("Select fields need a non-empty list of unique string options")
    if field_type == "reference":
        allowed_keys.add("target_entity_type_id")
        target = config.get("target_entity_type_id")
        if target is not None:
            try:
                target_id = uuid.UUID(str(target))
            except ValueError:
                raise ValueError("target_entity_type_id must be an entity-type id") from None
            if await get_type_in_world(db, world_id, target_id) is None:
                raise ValueError("target_entity_type_id must be an entity type in this world")
            config = {**config, "target_entity_type_id": str(target_id)}
    unknown = set(config) - allowed_keys
    if unknown:
        # Only a few: an imported file can hold any number of them.
        names = ", ".join(sorted(unknown)[:5])
        more = f" and {len(unknown) - 5} more" if len(unknown) > 5 else ""
        raise ValueError(f"Unknown config keys: {names}{more}")
    default = config.get("default")
    if default is not None:
        await check_field_value(
            db,
            world_id,
            field_type=field_type,
            config=config,
            label="default",
            value=default,
        )
    return config
