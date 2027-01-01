import uuid

from pydantic import BaseModel, Field

from app.schemas.lists import FailFastList


class TagCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class TagNamesIn(BaseModel):
    names: list[str] = Field(max_length=50)


class TagChanges(BaseModel):
    add: FailFastList[str] = Field(default_factory=list, max_length=50)
    remove: FailFastList[str] = Field(default_factory=list, max_length=50)


class TagWithCount(BaseModel):
    id: uuid.UUID
    name: str
    entity_count: int


class TagListPage(BaseModel):
    items: list[TagWithCount]
    total: int
    limit: int
    offset: int
