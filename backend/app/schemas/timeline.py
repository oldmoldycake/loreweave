import uuid

from pydantic import BaseModel, ConfigDict

from app.schemas.relationship import EntityRef


class TimelineEntityItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    slug: str
    entity_type_id: uuid.UUID
    summary: str
    start_era_id: uuid.UUID | None
    start_year: int | None
    start_month: int | None
    start_day: int | None
    end_era_id: uuid.UUID | None
    end_year: int | None
    end_month: int | None
    end_day: int | None


class TimelineRelationshipItem(BaseModel):
    id: uuid.UUID
    type_key: str
    label: str  # forward label; reads correctly along source→target
    source: EntityRef
    target: EntityRef
    note: str
    start_era_id: uuid.UUID | None
    start_year: int | None
    start_month: int | None
    start_day: int | None
    end_era_id: uuid.UUID | None
    end_year: int | None
    end_month: int | None
    end_day: int | None


class TimelineOut(BaseModel):
    entities: list[TimelineEntityItem]
    relationships: list[TimelineRelationshipItem]
    truncated: bool
