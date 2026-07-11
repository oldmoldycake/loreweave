import re
import uuid
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, FieldDefinition

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


async def field_ids_by_type(
    db: AsyncSession, world_id: uuid.UUID
) -> dict[uuid.UUID, set[str]]:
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


def merge_custom_fields(
    current: dict[str, Any], updates: dict[str, Any]
) -> dict[str, Any]:
    """PATCH semantics: per-key merge; an explicit null clears that key.
    Returns a fresh dict — JSONB columns must be reassigned, never mutated."""
    merged = dict(current)
    for key, value in updates.items():
        if value is None:
            merged.pop(key, None)
        else:
            merged[key] = value
    return merged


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
    if field_type in ("text", "markdown"):
        if not isinstance(value, str):
            raise ValueError(f"'{label}' must be a string")
    elif field_type == "number":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"'{label}' must be a number")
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
        options = config.get("options", [])
        if not isinstance(value, str) or value not in options:
            raise ValueError(f"'{label}' must be one of its configured options")
    elif field_type == "multi_select":
        options = config.get("options", [])
        if not isinstance(value, list) or not all(
            isinstance(v, str) for v in value
        ):
            raise ValueError(f"'{label}' must be a list of options")
        if len(set(value)) != len(value) or not all(v in options for v in value):
            raise ValueError(
                f"'{label}' must be unique values from its configured options"
            )
    elif field_type == "reference":
        try:
            entity_id = uuid.UUID(str(value))
        except ValueError:
            raise ValueError(f"'{label}' must be an entity id") from None
        entity = await db.scalar(
            select(Entity).where(Entity.id == entity_id, Entity.world_id == world_id)
        )
        if entity is None:
            raise ValueError(f"'{label}' must reference an entity in this world")
        target_type = config.get("target_entity_type_id")
        if target_type and str(entity.entity_type_id) != target_type:
            raise ValueError(
                f"'{label}' must reference an entity of the configured type"
            )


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
