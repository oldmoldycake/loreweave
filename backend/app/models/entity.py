import uuid
from typing import Any

from sqlalchemy import (
    Computed,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin
from app.models.tag import Tag


class EntityType(Base):
    __tablename__ = "entity_types"
    __table_args__ = (UniqueConstraint("world_id", "key"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    world_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("worlds.id", ondelete="CASCADE"), index=True
    )
    key: Mapped[str] = mapped_column(String(50))
    name: Mapped[str] = mapped_column(String(100))
    icon: Mapped[str] = mapped_column(String(50), default="box")
    color: Mapped[str] = mapped_column(String(7), default="#6366f1")
    is_builtin: Mapped[bool] = mapped_column(default=False)
    sort_order: Mapped[int] = mapped_column(default=0)


_SEARCH_TSV_SQL = (
    "setweight(to_tsvector('english', coalesce(name, '')), 'A') || "
    "setweight(to_tsvector('english', coalesce(summary, '')), 'B') || "
    "setweight(to_tsvector('english', coalesce(body, '')), 'C')"
)


class Entity(TimestampMixin, Base):
    __tablename__ = "entities"
    __table_args__ = (
        UniqueConstraint("world_id", "slug"),
        Index("ix_entities_world_type", "world_id", "entity_type_id"),
        Index("ix_entities_search_tsv", "search_tsv", postgresql_using="gin"),
        Index("ix_entities_custom_fields", "custom_fields", postgresql_using="gin"),
        Index(
            "ix_entities_world_start_year",
            "world_id",
            "start_year",
            postgresql_where=text("start_year IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    world_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("worlds.id", ondelete="CASCADE"), index=True
    )
    # No ondelete (NO ACTION) rather than RESTRICT: NO ACTION defers the
    # referencing check to the end of the statement, so it survives a
    # world's cascade delete (which drops entity_types and entities
    # together); RESTRICT checks per cascaded row and would abort partway.
    entity_type_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("entity_types.id"))
    name: Mapped[str] = mapped_column(String(200))
    slug: Mapped[str] = mapped_column(String(220))
    summary: Mapped[str] = mapped_column(String(1000), default="")
    body: Mapped[str] = mapped_column(Text, default="")
    # Private, non-canon notes for builders; hidden from viewers (v0.5 roles).
    dev_notes: Mapped[str] = mapped_column(Text, default="")
    # Excluded from the public read surface (Task 3+) even when the world
    # is published; editor-controlled per entity.
    hidden_from_public: Mapped[bool] = mapped_column(
        default=False, server_default=text("false"), nullable=False
    )
    # Custom-field values keyed by field-definition UUID (string): renames
    # never migrate data. ALWAYS assign a fresh dict — in-place mutation is
    # invisible to SQLAlchemy change tracking.
    custom_fields: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    # Calendar-aware in-world dates (v1.5): era FK + 1-based year/month/day
    # in the world's ACTIVE calendar. Same eight-column seam as Relationship;
    # ordering/validation flow through app/services/dates.py.
    # RESTRICT is a DB backstop only — the calendars API blocks breaking
    # edits with 409 + affected count before the FK can ever fire.
    start_era_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("calendar_eras.id", ondelete="RESTRICT"), default=None
    )
    start_year: Mapped[int | None] = mapped_column(default=None)
    start_month: Mapped[int | None] = mapped_column(default=None)
    start_day: Mapped[int | None] = mapped_column(default=None)
    end_era_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("calendar_eras.id", ondelete="RESTRICT"), default=None
    )
    end_year: Mapped[int | None] = mapped_column(default=None)
    end_month: Mapped[int | None] = mapped_column(default=None)
    end_day: Mapped[int | None] = mapped_column(default=None)
    search_tsv: Mapped[str] = mapped_column(
        TSVECTOR, Computed(_SEARCH_TSV_SQL, persisted=True), deferred=True
    )

    tags: Mapped[list[Tag]] = relationship(
        secondary="entity_tags", lazy="selectin", order_by="Tag.name", passive_deletes=True
    )
