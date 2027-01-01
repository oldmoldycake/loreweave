import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.dates import DatesIn, DatesOut
from app.services.map_geometry import geometry_error, style_error

# Widened from entity_type.COLOR_PATTERN: groups tolerate an alpha byte, since
# a legend colour is routinely wanted at partial opacity.
MAP_COLOR_PATTERN = r"^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$"

FeatureKind = Literal["pin", "region", "path", "label"]
FillMode = Literal["band", "flat", "none"]


class WorldMapOut(BaseModel):
    id: uuid.UUID
    name: str
    sort_order: int
    filename: str
    content_type: str
    size_bytes: int
    width: int
    height: int
    image_status: str
    # As WorldOut's cover_version. None for a map imported without its image.
    image_version: str | None
    created_at: datetime
    updated_at: datetime
    # object_key / render_key / thumb_key deliberately absent: storage layout
    # is internal; clients fetch via /maps/{id}/render|thumb|file.


class WorldMapListItem(WorldMapOut):
    # Counts features of EVERY kind. Renamed from pin_count in v2.0: once pins
    # are one kind of four, a map holding a dozen regions read "0 pins".
    feature_count: int


class WorldMapUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    sort_order: int | None = Field(default=None, ge=0)

    @field_validator("name", "sort_order")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("field may not be null")
        return value


class FeatureEntityOut(BaseModel):
    """Entity preview embedded in a feature — same fields the graph node
    carries. Renamed from PinEntityOut; the shape is unchanged, so the
    frontend's popover/inspector enrichment keeps working."""

    id: uuid.UUID
    name: str
    slug: str
    entity_type_id: uuid.UUID
    summary: str
    portrait_media_id: uuid.UUID | None
    portrait_thumb_ready: bool


class MapRef(BaseModel):
    id: uuid.UUID
    name: str


class MapFeatureCreate(DatesIn):
    """The dates say when the feature is there: a border that moved is two
    regions, one until then and one from then. None means it always was, or
    still is.

    Geometry and style are validated against `kind` here AND again in the
    service layer — JSONB cannot carry the 0<=x,y<=1 CHECK map_pins had, so
    neither site is redundant (spec section 1, Accepted regression)."""

    kind: FeatureKind
    geometry: dict[str, Any]
    style: dict[str, Any] = Field(default_factory=dict)
    group_id: uuid.UUID | None = None
    entity_id: uuid.UUID | None = None
    target_map_id: uuid.UUID | None = None
    label: str | None = Field(default=None, min_length=1, max_length=200)
    sort_order: int = Field(default=0, ge=0)
    hidden_from_public: bool = False

    @model_validator(mode="after")
    def _validate(self) -> "MapFeatureCreate":
        err = geometry_error(self.kind, self.geometry) or style_error(self.kind, self.style)
        if err is not None:
            raise ValueError(err)
        if self.entity_id is None and self.target_map_id is None and self.label is None:
            raise ValueError("a feature needs an entity, a target map, or a label")
        # A label feature IS its text; an entity link doesn't substitute.
        if self.kind == "label" and not self.label:
            raise ValueError("a label feature needs text in `label`")
        return self


class MapFeatureUpdate(DatesIn):
    """Partial update. `kind` is deliberately absent — it is a discriminator,
    not a property, and changing it would strand the geometry.

    geometry/style/sort_order/hidden_from_public reject explicit null; the
    dates and the four anchor-ish fields ACCEPT it (clearing them), and the
    route re-checks that at least one anchor remains after merging. The geometry SHAPE is checked by
    the route against the stored kind, which this schema cannot see."""

    geometry: dict[str, Any] | None = None
    style: dict[str, Any] | None = None
    group_id: uuid.UUID | None = None
    entity_id: uuid.UUID | None = None
    target_map_id: uuid.UUID | None = None
    label: str | None = Field(default=None, min_length=1, max_length=200)
    sort_order: int | None = Field(default=None, ge=0)
    hidden_from_public: bool | None = None

    @field_validator("geometry", "style", "sort_order", "hidden_from_public")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("field may not be null")
        return value


class MapFeatureOut(DatesOut):
    id: uuid.UUID
    map_id: uuid.UUID
    kind: str
    group_id: uuid.UUID | None
    label: str | None
    geometry: dict[str, Any]
    style: dict[str, Any]
    sort_order: int
    hidden_from_public: bool
    entity: FeatureEntityOut | None
    target_map: MapRef | None


class EntityMapFeatureOut(DatesOut):
    """Reverse lookup row, feeding both the entity page's 'On maps' list and
    the new Territory list (regions)."""

    id: uuid.UUID
    kind: str
    label: str | None
    map: MapRef


class MapFeatureGroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    color: str | None = Field(default=None, pattern=MAP_COLOR_PATTERN)
    fill: FillMode = "band"
    sort_order: int = Field(default=0, ge=0)
    hidden_from_public: bool = False


class MapFeatureGroupUpdate(BaseModel):
    """`color` accepts explicit null (back to the neutral token); everything
    else rejects it."""

    name: str | None = Field(default=None, min_length=1, max_length=80)
    color: str | None = Field(default=None, pattern=MAP_COLOR_PATTERN)
    fill: FillMode | None = None
    sort_order: int | None = Field(default=None, ge=0)
    hidden_from_public: bool | None = None

    @field_validator("name", "fill", "sort_order", "hidden_from_public")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("field may not be null")
        return value


class MapFeatureGroupOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    color: str | None
    fill: str
    sort_order: int
    hidden_from_public: bool
