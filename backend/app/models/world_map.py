import uuid

from sqlalchemy import CheckConstraint, ForeignKey, String, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin

IMAGE_STATUSES = ("pending", "ready", "failed")


class WorldMap(TimestampMixin, Base):
    """A world-scoped map image. Class is WorldMap (not Map) to avoid the
    builtin; table stays `maps`."""

    __tablename__ = "maps"
    __table_args__ = (
        CheckConstraint("image_status IN ('pending', 'ready', 'failed')", name="image_status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    world_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("worlds.id", ondelete="CASCADE"), index=True
    )
    # Users aren't deletable in-app; plain FK (NO ACTION) — same as Media.
    uploader_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    name: Mapped[str] = mapped_column(String(200))
    sort_order: Mapped[int] = mapped_column(default=0)
    filename: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column()
    # Intrinsic pixel dimensions of the ORIGINAL upload, stamped synchronously
    # at upload time. Pin x/y are normalized against these.
    width: Mapped[int] = mapped_column()
    height: Mapped[int] = mapped_column()
    # worlds/{world_id}/maps/{map_id}/{rev}/original.{ext} — the rev segment
    # exists because stream_media_object's ETag is key-derived and assumes a
    # key's content never changes: replacing the image writes NEW keys.
    object_key: Mapped[str] = mapped_column(String(500), unique=True)
    render_key: Mapped[str | None] = mapped_column(String(500))
    thumb_key: Mapped[str | None] = mapped_column(String(500))
    # Rendition/thumb pipeline state (worker job), not upload state: the
    # original is streamable as soon as the row exists.
    image_status: Mapped[str] = mapped_column(
        String(20), default="pending", server_default="pending"
    )


class MapPin(TimestampMixin, Base):
    __tablename__ = "map_pins"
    __table_args__ = (
        CheckConstraint("x >= 0 AND x <= 1 AND y >= 0 AND y <= 1", name="xy_normalized"),
        # A pin must point at or say something.
        CheckConstraint(
            "entity_id IS NOT NULL OR target_map_id IS NOT NULL OR label IS NOT NULL",
            name="anchor_present",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    map_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("maps.id", ondelete="CASCADE"), index=True)
    # Pin dies with its entity — mirrors relationships/mentions.
    entity_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("entities.id", ondelete="CASCADE"), index=True, default=None
    )
    # Nested-map drill-down target; dies with the target map.
    target_map_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("maps.id", ondelete="CASCADE"), default=None
    )
    # Display override for entity/map pins; the whole identity of a free pin.
    label: Mapped[str | None] = mapped_column(String(200), default=None)
    # Normalized [0,1] against the map's ORIGINAL intrinsic width/height —
    # image replacement at a new resolution and future tiling need no
    # coordinate migration. Python float maps to double precision.
    x: Mapped[float] = mapped_column()
    y: Mapped[float] = mapped_column()
    hidden_from_public: Mapped[bool] = mapped_column(default=False, server_default=text("false"))
