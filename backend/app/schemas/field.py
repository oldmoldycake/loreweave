import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

FieldType = Literal[
    "text",
    "markdown",
    "number",
    "boolean",
    "date",
    "single_select",
    "multi_select",
    "reference",
]


class FieldDefinitionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    entity_type_id: uuid.UUID
    key: str
    label: str
    field_type: FieldType
    config: dict[str, Any]
    required: bool
    sort_order: int
    created_at: datetime
    updated_at: datetime


class FieldDefinitionCreate(BaseModel):
    label: str = Field(min_length=1, max_length=100)
    field_type: FieldType
    config: dict[str, Any] = Field(default_factory=dict)
    required: bool = False


class FieldDefinitionUpdate(BaseModel):
    # field_type is immutable (stored values would silently change meaning);
    # key is immutable (values are keyed by id — keys are for humans).
    label: str | None = Field(default=None, min_length=1, max_length=100)
    config: dict[str, Any] | None = None
    required: bool | None = None
    sort_order: int | None = None

    @field_validator("label", "config", "required", "sort_order")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("field may not be null")
        return value
