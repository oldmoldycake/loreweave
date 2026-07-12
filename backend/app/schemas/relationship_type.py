import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator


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


class RelationshipTypeUpdate(BaseModel):
    # Flags and key are immutable: the canonical-order invariant for
    # symmetric storage depends on flags never changing after creation.
    forward_label: str | None = Field(default=None, min_length=1, max_length=100)
    inverse_label: str | None = Field(default=None, min_length=1, max_length=100)

    @field_validator("forward_label", "inverse_label")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("field may not be null")
        return value
