import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class WorldMapOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    sort_order: int
    filename: str
    content_type: str
    size_bytes: int
    width: int
    height: int
    image_status: str
    created_at: datetime
    updated_at: datetime
    # object_key / render_key / thumb_key deliberately absent: storage layout
    # is internal; clients fetch via /maps/{id}/render|thumb|file.


class WorldMapListItem(WorldMapOut):
    pin_count: int


class WorldMapUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    sort_order: int | None = Field(default=None, ge=0)

    @field_validator("name", "sort_order")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("field may not be null")
        return value


class PinEntityOut(BaseModel):
    """Entity preview embedded in a pin — same fields the graph node carries."""

    id: uuid.UUID
    name: str
    slug: str
    entity_type_id: uuid.UUID
    summary: str
    portrait_media_id: uuid.UUID | None
    portrait_thumb_ready: bool


class PinMapRef(BaseModel):
    id: uuid.UUID
    name: str


class MapPinCreate(BaseModel):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    entity_id: uuid.UUID | None = None
    target_map_id: uuid.UUID | None = None
    label: str | None = Field(default=None, min_length=1, max_length=200)
    hidden_from_public: bool = False

    @model_validator(mode="after")
    def _anchor_present(self) -> "MapPinCreate":
        if self.entity_id is None and self.target_map_id is None and self.label is None:
            raise ValueError("a pin needs an entity, a target map, or a label")
        return self


class MapPinUpdate(BaseModel):
    """Partial update. x/y/hidden_from_public reject explicit null; the three
    anchor fields ACCEPT explicit null (clearing a link) — the route re-checks
    that at least one anchor remains after merging."""

    x: float | None = Field(default=None, ge=0, le=1)
    y: float | None = Field(default=None, ge=0, le=1)
    entity_id: uuid.UUID | None = None
    target_map_id: uuid.UUID | None = None
    label: str | None = Field(default=None, min_length=1, max_length=200)
    hidden_from_public: bool | None = None

    @field_validator("x", "y", "hidden_from_public")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("field may not be null")
        return value


class MapPinOut(BaseModel):
    id: uuid.UUID
    map_id: uuid.UUID
    x: float
    y: float
    label: str | None
    hidden_from_public: bool
    entity: PinEntityOut | None
    target_map: PinMapRef | None


class EntityMapPinOut(BaseModel):
    """Reverse lookup row for the entity page's 'On maps' section."""

    id: uuid.UUID
    x: float
    y: float
    label: str | None
    map: PinMapRef
