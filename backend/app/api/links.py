from fastapi import APIRouter

router = APIRouter(prefix="/worlds/{world_id}/entities/{entity_id}", tags=["links"])
