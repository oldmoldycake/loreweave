import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

from app.schemas.dates import DatesOut

Change = Literal["type", "name", "summary", "body", "dev_notes", "custom_fields", "dates"]


class EntityVersionListItem(BaseModel):
    number: int
    created_at: datetime
    # None if it isn't known, or if they deleted their account
    author: str | None
    # What's different from the version before. Empty for the first one.
    changes: list[Change]


class EntityVersionPage(BaseModel):
    """Newest first. The newest one is what the entity says now."""

    items: list[EntityVersionListItem]
    total: int


class EntityVersionContent(DatesOut):
    model_config = ConfigDict(from_attributes=True)

    entity_type_id: uuid.UUID | None  # None if the type was deleted
    name: str
    summary: str
    body: str
    dev_notes: str
    custom_fields: dict[str, Any]


class EntityVersionOut(EntityVersionContent):
    number: int
    created_at: datetime
    author: str | None
    previous: EntityVersionContent | None
