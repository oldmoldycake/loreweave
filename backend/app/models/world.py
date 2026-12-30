import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin

WORLD_ROLES = ("owner", "editor", "viewer")


class World(TimestampMixin, Base):
    __tablename__ = "worlds"
    __table_args__ = (
        # Nullable status: NULL means no cover is set. Mirrors the maps
        # image_status check, widened to allow NULL.
        CheckConstraint(
            "cover_status IS NULL OR cover_status IN ('pending', 'ready', 'failed')",
            name="cover_status",
        ),
        CheckConstraint("mood IN ('ember', 'sea', 'star', 'parchment')", name="mood"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(200))
    slug: Mapped[str] = mapped_column(String(220), unique=True)
    description: Mapped[str] = mapped_column(Text, default="")
    # Sets the colors and backdrop of the world's pages.
    mood: Mapped[str] = mapped_column(String(20), default="ember", server_default="ember")
    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    published: Mapped[bool] = mapped_column(
        default=False, server_default=text("false"), nullable=False
    )
    # v1.10 world cover images. All three nullable — a world may have no
    # cover. World-scoped (one optional hero image per world), so these live
    # on the row itself rather than a separate table, but they mirror the
    # maps image columns: the original key + a worker-rendered thumb key +
    # the thumb pipeline's status. Keys carry a {rev} path segment because
    # stream_media_object's ETag is key-derived and assumes a key's content
    # never changes — replacing the cover writes NEW keys under a fresh rev.
    # There is deliberately no cover_render_key: unlike a map, a cover's
    # display (hero) serves the original directly.
    cover_object_key: Mapped[str | None] = mapped_column(String(500), default=None)
    cover_thumb_key: Mapped[str | None] = mapped_column(String(500), default=None)
    cover_status: Mapped[str | None] = mapped_column(String(20), default=None)


class WorldMember(Base):
    __tablename__ = "world_members"
    __table_args__ = (CheckConstraint("role IN ('owner', 'editor', 'viewer')", name="role"),)

    world_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("worlds.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    role: Mapped[str] = mapped_column(String(20))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
