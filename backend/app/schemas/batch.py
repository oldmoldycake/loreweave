import uuid
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field


class _BatchBase(BaseModel):
    entity_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)


class BatchAddTags(_BatchBase):
    operation: Literal["add_tags"]
    tags: list[str] = Field(min_length=1, max_length=50)


class BatchRemoveTags(_BatchBase):
    operation: Literal["remove_tags"]
    tags: list[str] = Field(min_length=1, max_length=50)


class BatchSetField(_BatchBase):
    operation: Literal["set_field"]
    field_definition_id: uuid.UUID
    value: Any = None  # null clears the field on every selected entity


class BatchAddRelationship(_BatchBase):
    operation: Literal["add_relationship"]
    relationship_type_id: uuid.UUID
    target_entity_id: uuid.UUID


BatchOperation = Annotated[
    BatchAddTags | BatchRemoveTags | BatchSetField | BatchAddRelationship,
    Field(discriminator="operation"),
]


class BatchResult(BaseModel):
    updated: int
    skipped: int
