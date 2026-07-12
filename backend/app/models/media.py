import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

MEDIA_ROLES = ("portrait", "map", "gallery")
THUMB_STATUSES = ("pending", "ready", "failed")


class Media(Base):
    __tablename__ = "media"
    __table_args__ = (
        CheckConstraint(
            "media_role IN ('portrait', 'map', 'gallery')", name="media_role"
        ),
        CheckConstraint(
            "thumb_status IN ('pending', 'ready', 'failed')", name="thumb_status"
        ),
        Index("ix_media_entity_role", "entity_id", "media_role"),
        # One portrait per entity as a DB invariant. The write path demotes
        # the old portrait to gallery first ("replacing swaps"); races land
        # in the IntegrityError→409 net.
        Index(
            "uq_media_entity_portrait",
            "entity_id",
            unique=True,
            postgresql_where=text("media_role = 'portrait'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    world_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("worlds.id", ondelete="CASCADE"), index=True
    )
    entity_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("entities.id", ondelete="CASCADE"), index=True
    )
    # Users aren't deletable in-app; plain FK (NO ACTION).
    uploader_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    media_role: Mapped[str] = mapped_column(String(20), default="gallery")
    sort_order: Mapped[int] = mapped_column(default=0)
    filename: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column()
    # worlds/{world_id}/media/{media_id}/original.{ext} — never exposed to
    # clients; serving goes through the authenticated stream routes.
    object_key: Mapped[str] = mapped_column(String(500), unique=True)
    thumb_key: Mapped[str | None] = mapped_column(String(500))
    thumb_status: Mapped[str] = mapped_column(
        String(20), default="pending", server_default="pending"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
