import uuid
from typing import Any

from sqlalchemy import CheckConstraint, ForeignKey, String, text
from sqlalchemy.dialects.postgresql import JSONB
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
    # Empty once the uploader has deleted their account — same as Media.
    uploader_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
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


class MapFeatureGroup(TimestampMixin, Base):
    """A world-scoped legend entry — defined once with one colour and one
    default fill, like an entity type, and shown on whichever maps use it.
    World-scoped rather than map-scoped so "Political" isn't re-created with a
    drifting colour on every nested map (v2.0 decision 9)."""

    __tablename__ = "map_feature_groups"
    __table_args__ = (CheckConstraint("fill IN ('band', 'flat', 'none')", name="fill"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    world_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("worlds.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(80))
    # #rrggbb or #rrggbbaa; NULL means "inherit the neutral token".
    color: Mapped[str | None] = mapped_column(String(9), default=None)
    fill: Mapped[str] = mapped_column(String(10), default="band", server_default="band")
    sort_order: Mapped[int] = mapped_column(default=0, server_default=text("0"))
    hidden_from_public: Mapped[bool] = mapped_column(default=False, server_default=text("false"))


class MapFeature(TimestampMixin, Base):
    """Pins, regions, paths and labels in one table, discriminated by `kind`.
    One table rather than a parallel map_shapes so validity, grouping, styling,
    entity linking and public hiding are written exactly once (v2.0 decision 4).

    Absorbs and replaces the v1.9 `map_pins` table; the migration carries pin
    ids across unchanged because `?pin=` deep links are already in the wild."""

    __tablename__ = "map_features"
    __table_args__ = (
        CheckConstraint("kind IN ('pin', 'region', 'path', 'label')", name="kind"),
        # A feature must point at or say something — same rule map_pins had.
        CheckConstraint(
            "entity_id IS NOT NULL OR target_map_id IS NOT NULL OR label IS NOT NULL",
            name="anchor_present",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    map_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("maps.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(10))
    # SET NULL, not CASCADE: deleting a group ungroups its features rather than
    # destroying hand-drawn geometry.
    group_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("map_feature_groups.id", ondelete="SET NULL"), index=True, default=None
    )
    # Feature dies with its entity — mirrors relationships, mentions, and the
    # pins this table replaces.
    entity_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("entities.id", ondelete="CASCADE"), index=True, default=None
    )
    # Nested-map drill-down target. CASCADE is for a feature with nothing but
    # this link: deleting a map through the API first clears it on the others.
    target_map_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("maps.id", ondelete="CASCADE"), default=None
    )
    # Display override for anchored features, the whole identity of a free one,
    # and the text of a `label` feature.
    label: Mapped[str | None] = mapped_column(String(200), default=None)
    # Normalized [0,1] against the map's ORIGINAL intrinsic width/height, so
    # image replacement at a new resolution and future tiling need no
    # coordinate migration. Shape per kind: pin/label {x,y}; path
    # {pts:[[x,y],...]}; region {rings:[[[x,y],...]]} with the outer ring first
    # and later rings as holes.
    #
    # ACCEPTED REGRESSION: map_pins carried a DB CHECK enforcing 0<=x,y<=1.
    # Coordinates inside JSONB cannot be constrained that cheaply, so bounds
    # enforcement lives in the Pydantic schema at the boundary PLUS a
    # service-layer check (app/services/map_geometry.py). Both sites are tested
    # directly because the DB no longer backstops them.
    geometry: Mapped[dict[str, Any]] = mapped_column(JSONB)
    style: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    sort_order: Mapped[int] = mapped_column(default=0, server_default=text("0"))
    hidden_from_public: Mapped[bool] = mapped_column(default=False, server_default=text("false"))
    # When the feature is there (app/services/dates.py, DATE_FIELDS); an empty
    # side is open. RESTRICT is a DB backstop only; the calendars API blocks
    # breaking edits with 409 + an affected count first, and calendar_store's
    # DATED_MODELS includes this model so that guard stays complete.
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
