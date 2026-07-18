import uuid
from typing import Any

from sqlalchemy import CheckConstraint, ForeignKey, String, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin

FIELD_TYPES = (
    "text",
    "markdown",
    "number",
    "boolean",
    "date",
    "single_select",
    "multi_select",
    "reference",
)


class FieldDefinition(TimestampMixin, Base):
    __tablename__ = "field_definitions"
    __table_args__ = (
        # Keys are human-stable slugs within a type; entity values are keyed
        # by definition id, so label/key renames never migrate data.
        UniqueConstraint("entity_type_id", "key"),
        # String + CHECK (like world_members.role), not a PG enum: adding a
        # field type later is a one-line migration, not an ALTER TYPE dance.
        CheckConstraint(
            "field_type IN ('text', 'markdown', 'number', 'boolean', 'date',"
            " 'single_select', 'multi_select', 'reference')",
            name="field_type",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    world_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("worlds.id", ondelete="CASCADE"), index=True
    )
    # CASCADE (not NO ACTION): deleting a type must drop its definitions,
    # and cascades compose fine with the world cascade (the v0.2 lesson was
    # about RESTRICT, migration fdf026b7e3fe).
    entity_type_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("entity_types.id", ondelete="CASCADE"), index=True
    )
    key: Mapped[str] = mapped_column(String(50))
    label: Mapped[str] = mapped_column(String(100))
    field_type: Mapped[str] = mapped_column(String(20))
    # Per-type extras: selects use {"options": [...]}; reference may set
    # {"target_entity_type_id": "<uuid>"}; any type may set {"default": ...}
    # (a form preset — the server never auto-writes it into values).
    config: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    required: Mapped[bool] = mapped_column(default=False)
    sort_order: Mapped[int] = mapped_column(default=0)
