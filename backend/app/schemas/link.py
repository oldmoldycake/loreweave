from pydantic import BaseModel

from app.schemas.relationship import EntityRef


class ResolvedLink(BaseModel):
    # The target's CURRENT name — resolved mentions don't store the prose
    # spelling; the renderer matches case-insensitively.
    name: str
    entity: EntityRef


class EntityLinksOut(BaseModel):
    resolved: list[ResolvedLink]
    unresolved: list[str]
