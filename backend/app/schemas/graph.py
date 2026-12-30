import uuid

from pydantic import BaseModel


class GraphNode(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    entity_type_id: uuid.UUID
    has_more: bool
    summary: str
    degree: int
    portrait_media_id: uuid.UUID | None
    portrait_thumb_ready: bool


class GraphEdge(BaseModel):
    id: uuid.UUID
    source: uuid.UUID
    target: uuid.UUID
    type_key: str
    label: str  # forward label; reads correctly along source→target
    is_directional: bool


class GraphMention(BaseModel):
    """A [[link]] in the text of `source` that names `target`."""

    source: uuid.UUID
    target: uuid.UUID


class GraphOut(BaseModel):
    root: uuid.UUID
    truncated: bool
    nodes: list[GraphNode]
    edges: list[GraphEdge]


class GraphOverviewOut(BaseModel):
    truncated: bool
    nodes: list[GraphNode]
    edges: list[GraphEdge]
    mentions: list[GraphMention]
