import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.entity import TagOut
from app.schemas.lists import FailFastList
from app.services.dates import MAX_STORED_YEAR


class EntityRef(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    slug: str
    entity_type_id: uuid.UUID


class RelationshipCreate(BaseModel):
    relationship_type_id: uuid.UUID
    source_entity_id: uuid.UUID
    target_entity_id: uuid.UUID
    start_era_id: uuid.UUID | None = None
    start_year: int | None = Field(default=None, le=MAX_STORED_YEAR)
    start_month: int | None = Field(default=None, ge=1)
    start_day: int | None = Field(default=None, ge=1)
    end_era_id: uuid.UUID | None = None
    end_year: int | None = Field(default=None, le=MAX_STORED_YEAR)
    end_month: int | None = Field(default=None, ge=1)
    end_day: int | None = Field(default=None, ge=1)
    note: str = ""
    weight: int | None = Field(default=None, ge=1)
    tags: FailFastList[str] = Field(default_factory=list, max_length=50)


class RelationshipUpdate(BaseModel):
    # source/target/type are deliberately absent: rewiring is delete+recreate,
    # which keeps the symmetric canonical-order invariant write-once.
    start_era_id: uuid.UUID | None = None
    start_year: int | None = Field(default=None, le=MAX_STORED_YEAR)
    start_month: int | None = Field(default=None, ge=1)
    start_day: int | None = Field(default=None, ge=1)
    end_era_id: uuid.UUID | None = None
    end_year: int | None = Field(default=None, le=MAX_STORED_YEAR)
    end_month: int | None = Field(default=None, ge=1)
    end_day: int | None = Field(default=None, ge=1)
    note: str | None = None
    weight: int | None = Field(default=None, ge=1)
    tags: FailFastList[str] | None = Field(default=None, max_length=50)

    @field_validator("note", "tags")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        # Dates and weight are genuinely nullable (null clears them); note and
        # tags are not — explicit null would violate NOT NULL / list semantics.
        if value is None:
            raise ValueError("field may not be null")
        return value


class RelationshipOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    relationship_type_id: uuid.UUID
    source: EntityRef
    target: EntityRef
    start_era_id: uuid.UUID | None
    start_year: int | None
    start_month: int | None
    start_day: int | None
    end_era_id: uuid.UUID | None
    end_year: int | None
    end_month: int | None
    end_day: int | None
    note: str
    weight: int | None
    tags: list[TagOut]
    created_at: datetime
    updated_at: datetime


class RelationshipListPage(BaseModel):
    items: list[RelationshipOut]
    total: int
    limit: int
    offset: int
