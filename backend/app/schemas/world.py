import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class WorldCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=10_000)


class WorldOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    slug: str
    description: str
    owner_id: uuid.UUID
    # The CALLER's role in this world (not an attribute of the world row) —
    # populated by app/api/worlds.py::world_out.
    role: str
    created_at: datetime
    updated_at: datetime
