import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin
from app.models.entity import Entity
from app.models.tag import Tag


class RelationshipType(Base):
    __tablename__ = "relationship_types"
    __table_args__ = (
        UniqueConstraint("world_id", "key"),
        # A type is either directional (distinct labels per direction) or
        # symmetric (one label read from both ends) — never both, never neither.
        CheckConstraint(
            "is_directional != is_symmetric", name="directional_xor_symmetric"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    world_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("worlds.id", ondelete="CASCADE"), index=True
    )
    key: Mapped[str] = mapped_column(String(50))
    forward_label: Mapped[str] = mapped_column(String(100))
    # Equals forward_label for symmetric types (auto-filled on create).
    inverse_label: Mapped[str] = mapped_column(String(100))
    is_directional: Mapped[bool] = mapped_column(default=True)
    is_symmetric: Mapped[bool] = mapped_column(default=False)
    is_builtin: Mapped[bool] = mapped_column(default=False)
    sort_order: Mapped[int] = mapped_column(default=0)


class Relationship(TimestampMixin, Base):
    __tablename__ = "relationships"
    __table_args__ = (
        # Symmetric pairs are stored in canonical order (source = lower UUID),
        # so this blocks exact AND mirror duplicates; different types may
        # still link the same pair.
        UniqueConstraint(
            "relationship_type_id", "source_entity_id", "target_entity_id"
        ),
        CheckConstraint(
            "source_entity_id != target_entity_id", name="no_self_relation"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    world_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("worlds.id", ondelete="CASCADE"), index=True
    )
    # NO ACTION, not RESTRICT: deleting a world cascades types and
    # relationships in one statement; RESTRICT would block it (v0.2 lesson,
    # migration fdf026b7e3fe).
    relationship_type_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("relationship_types.id", ondelete="NO ACTION")
    )
    source_entity_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("entities.id", ondelete="CASCADE"), index=True
    )
    target_entity_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("entities.id", ondelete="CASCADE"), index=True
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
    note: Mapped[str] = mapped_column(Text, default="")
    weight: Mapped[int | None] = mapped_column(default=None)

    source: Mapped[Entity] = relationship(
        foreign_keys=[source_entity_id], lazy="selectin"
    )
    target: Mapped[Entity] = relationship(
        foreign_keys=[target_entity_id], lazy="selectin"
    )
    tags: Mapped[list[Tag]] = relationship(
        secondary="relationship_tags", lazy="selectin", order_by="Tag.name",
        passive_deletes=True,
    )


class RelationshipTag(Base):
    __tablename__ = "relationship_tags"

    relationship_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("relationships.id", ondelete="CASCADE"), primary_key=True
    )
    tag_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
