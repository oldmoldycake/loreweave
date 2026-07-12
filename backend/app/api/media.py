from fastapi import APIRouter

# Two path families share this router: /entities/{entity_id}/media (attach
# to an entity) and /media/{media_id}[/file|/thumb] (manage/serve by id).
router = APIRouter(prefix="/worlds/{world_id}", tags=["media"])
