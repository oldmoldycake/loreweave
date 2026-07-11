import uuid

from pydantic import BaseModel


class SearchResult(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    entity_type_id: uuid.UUID
    rank: float
    snippet: str
