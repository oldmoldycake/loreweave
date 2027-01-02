import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.services.dates import MAX_STORED_YEAR


class EntityTypeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    key: str
    name: str
    icon: str
    color: str
    is_builtin: bool
    sort_order: int


class EntityTypeListItem(EntityTypeOut):
    entity_count: int


class TagOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str


class EntityCreate(BaseModel):
    entity_type_id: uuid.UUID
    name: str = Field(min_length=1, max_length=200)
    summary: str = Field(default="", max_length=1000)
    body: str = ""
    dev_notes: str = ""
    custom_fields: dict[str, Any] = Field(default_factory=dict)
    start_era_id: uuid.UUID | None = None
    start_year: int | None = Field(default=None, le=MAX_STORED_YEAR)
    start_month: int | None = Field(default=None, ge=1)
    start_day: int | None = Field(default=None, ge=1)
    end_era_id: uuid.UUID | None = None
    end_year: int | None = Field(default=None, le=MAX_STORED_YEAR)
    end_month: int | None = Field(default=None, ge=1)
    end_day: int | None = Field(default=None, ge=1)
    hidden_from_public: bool = False


class EntityUpdate(BaseModel):
    entity_type_id: uuid.UUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=200)
    summary: str | None = Field(default=None, max_length=1000)
    body: str | None = None
    dev_notes: str | None = None
    # Per-key merge on the server; a null VALUE clears that key, but the
    # whole object may not be null.
    custom_fields: dict[str, Any] | None = None
    # Dates are genuinely nullable: explicit null clears them (same contract
    # as RelationshipUpdate) — deliberately NOT in _reject_explicit_null.
    start_era_id: uuid.UUID | None = None
    start_year: int | None = Field(default=None, le=MAX_STORED_YEAR)
    start_month: int | None = Field(default=None, ge=1)
    start_day: int | None = Field(default=None, ge=1)
    end_era_id: uuid.UUID | None = None
    end_year: int | None = Field(default=None, le=MAX_STORED_YEAR)
    end_month: int | None = Field(default=None, ge=1)
    end_day: int | None = Field(default=None, ge=1)
    hidden_from_public: bool | None = None

    @field_validator(
        "entity_type_id",
        "name",
        "summary",
        "body",
        "dev_notes",
        "custom_fields",
        "hidden_from_public",
    )
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("field may not be null")
        return value


class EntityOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    entity_type_id: uuid.UUID
    name: str
    slug: str
    # Whether the name would give another one. Not a column: see entity_out.
    slug_outdated: bool = False
    summary: str
    body: str
    dev_notes: str
    hidden_from_public: bool
    # Not an Entity column — set by app/api/entities.py::entity_out from a
    # portrait join/lookup after model_validate (same pattern as dev_notes
    # redaction below and custom_fields orphan-stripping above it).
    portrait_media_id: uuid.UUID | None = None
    custom_fields: dict[str, Any]
    start_era_id: uuid.UUID | None
    start_year: int | None
    start_month: int | None
    start_day: int | None
    end_era_id: uuid.UUID | None
    end_year: int | None
    end_month: int | None
    end_day: int | None
    tags: list[TagOut]
    created_at: datetime
    updated_at: datetime


class EntityListPage(BaseModel):
    items: list[EntityOut]
    total: int
    limit: int
    offset: int
