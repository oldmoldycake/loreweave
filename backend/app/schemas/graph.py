import uuid

from pydantic import BaseModel


class GraphNode(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    entity_type_id: uuid.UUID
    has_more: bool


class GraphEdge(BaseModel):
    id: uuid.UUID
    source: uuid.UUID
    target: uuid.UUID
    type_key: str
    label: str          # forward label; reads correctly along source→target
    is_directional: bool


class GraphOut(BaseModel):
    root: uuid.UUID
    truncated: bool
    nodes: list[GraphNode]
    edges: list[GraphEdge]
