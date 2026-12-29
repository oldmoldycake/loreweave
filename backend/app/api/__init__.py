from fastapi import APIRouter

from app.api import (
    admin,
    auth,
    batch,
    calendars,
    entities,
    entity_types,
    entity_versions,
    fields,
    graph,
    health,
    invitations,
    links,
    maps,
    media,
    members,
    public,
    relationship_types,
    relationships,
    search,
    tags,
    templates,
    timeline,
    world_files,
    worlds,
)

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(admin.router)
api_router.include_router(worlds.router)
api_router.include_router(world_files.router)
# Literal /entities/... prefixes before /entities/{entity_id}: routers match
# in include order, and a path-param route would otherwise capture the
# literal segment (v0.3 lesson with /relationships/types).
api_router.include_router(entity_types.router)
api_router.include_router(fields.router)
api_router.include_router(batch.router)
api_router.include_router(templates.router)
api_router.include_router(links.router)
api_router.include_router(entities.router)
api_router.include_router(entity_versions.router)
api_router.include_router(tags.router)
api_router.include_router(search.router)
api_router.include_router(relationship_types.router)
api_router.include_router(relationships.router)
api_router.include_router(graph.router)
api_router.include_router(timeline.router)
api_router.include_router(calendars.router)
api_router.include_router(members.router)
api_router.include_router(invitations.router)
api_router.include_router(invitations.public_router)
api_router.include_router(maps.groups_router)
api_router.include_router(maps.router)
api_router.include_router(maps.entity_features_router)
api_router.include_router(media.router)
api_router.include_router(public.router)
