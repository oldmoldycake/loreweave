from fastapi import APIRouter

from app.api import auth, entities, health, search, tags, worlds

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(worlds.router)
api_router.include_router(entities.router)
api_router.include_router(tags.router)
api_router.include_router(search.router)
