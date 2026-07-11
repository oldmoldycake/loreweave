import uuid

from pydantic import BaseModel, ConfigDict, Field


class RelationshipTypeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    key: str
    forward_label: str
    inverse_label: str
    is_directional: bool
    is_symmetric: bool
    is_builtin: bool
    sort_order: int


class RelationshipTypeCreate(BaseModel):
    forward_label: str = Field(min_length=1, max_length=100)
    inverse_label: str | None = Field(default=None, min_length=1, max_length=100)
    is_directional: bool
