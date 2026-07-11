from fastapi import APIRouter

from app.api import (
    auth,
    entities,
    graph,
    health,
    relationship_types,
    relationships,
    search,
    tags,
    worlds,
)

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(worlds.router)
api_router.include_router(entities.router)
api_router.include_router(tags.router)
api_router.include_router(search.router)
# types before relationships: /relationships/types must never be captured
# by /relationships/{relationship_id} (routers match in include order).
api_router.include_router(relationship_types.router)
api_router.include_router(relationships.router)
api_router.include_router(graph.router)
