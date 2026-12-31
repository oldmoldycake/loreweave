import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

Mood = Literal["ember", "sea", "star", "parchment"]


class WorldCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=10_000)


class WorldTransfer(BaseModel):
    # The new owner, who has to be a member already.
    user_id: uuid.UUID


class WorldUpdate(BaseModel):
    # All non-null, so an explicit null is rejected below.
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=10_000)
    mood: Mood | None = None
    # Owner-only (app/api/worlds.py enforces the role check on this field
    # specifically).
    published: bool | None = None

    @field_validator("name", "description", "mood", "published")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("field may not be null")
        return value


class WorldOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    slug: str
    description: str
    mood: Mood
    owner_id: uuid.UUID
    published: bool
    # The CALLER's role in this world (not an attribute of the world row) —
    # populated by app/api/worlds.py::world_out.
    role: str
    # None of these are World columns — all come from app/services/worlds.py's
    # entity-count/last-edit queries via world_out, same non-attribute
    # pattern as `role` above.
    entity_count: int
    hidden_entity_count: int
    last_entity_edit: datetime | None
    # Cover-image pipeline state: None when no cover is set, else
    # pending/ready/failed. The storage keys stay internal (like the maps
    # schema) — clients fetch the image via /worlds/{id}/cover[/thumb].
    cover_status: str | None
    # Another one whenever the picture is: goes into its address (see
    # app/services/media.py::image_version). None when no cover is set.
    cover_version: str | None
    created_at: datetime
    updated_at: datetime
