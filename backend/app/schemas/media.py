import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MediaRole = Literal["portrait", "map", "gallery"]


class MediaOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    entity_id: uuid.UUID
    media_role: str
    sort_order: int
    filename: str
    content_type: str
    size_bytes: int
    thumb_status: str
    created_at: datetime
    # object_key / thumb_key are deliberately absent: storage layout is
    # internal; clients fetch via /media/{id}/file and /media/{id}/thumb.


class MediaUpdate(BaseModel):
    media_role: MediaRole | None = None
    sort_order: int | None = Field(default=None, ge=0)

    @field_validator("media_role", "sort_order")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("field may not be null")
        return value
