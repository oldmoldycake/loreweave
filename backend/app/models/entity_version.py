import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class EntityVersion(Base):
    """What an entity said after one save (app/services/entity_versions.py).
    The newest is what it says now."""

    __tablename__ = "entity_versions"

    entity_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("entities.id", ondelete="CASCADE"), primary_key=True
    )
    number: Mapped[int] = mapped_column(primary_key=True)  # 1, 2, 3… for each entity
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # None if they deleted their account, or if it isn't known who it was: the
    # text is older than the history, or came with an imported world.
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), default=None
    )

    # The same columns as Entity's. Old versions don't stand in the way of
    # deleting a type or an era, unlike entities, so here those become None.
    entity_type_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("entity_types.id", ondelete="SET NULL")
    )
    name: Mapped[str] = mapped_column(String(200))
    summary: Mapped[str] = mapped_column(String(1000))
    body: Mapped[str] = mapped_column(Text)
    dev_notes: Mapped[str] = mapped_column(Text)
    custom_fields: Mapped[dict[str, Any]] = mapped_column(JSONB)
    start_era_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("calendar_eras.id", ondelete="SET NULL")
    )
    start_year: Mapped[int | None]
    start_month: Mapped[int | None]
    start_day: Mapped[int | None]
    end_era_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("calendar_eras.id", ondelete="SET NULL")
    )
    end_year: Mapped[int | None]
    end_month: Mapped[int | None]
    end_day: Mapped[int | None]
