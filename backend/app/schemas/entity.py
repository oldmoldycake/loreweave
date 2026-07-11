import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class EntityTypeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    key: str
    name: str
    icon: str
    color: str
    is_builtin: bool
    sort_order: int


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


class EntityUpdate(BaseModel):
    entity_type_id: uuid.UUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=200)
    summary: str | None = Field(default=None, max_length=1000)
    body: str | None = None
    dev_notes: str | None = None


class EntityOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    entity_type_id: uuid.UUID
    name: str
    slug: str
    summary: str
    body: str
    dev_notes: str
    tags: list[TagOut]
    created_at: datetime
    updated_at: datetime


class EntityListPage(BaseModel):
    items: list[EntityOut]
    total: int
    limit: int
    offset: int
