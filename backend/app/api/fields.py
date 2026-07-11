from fastapi import APIRouter

router = APIRouter(
    prefix="/worlds/{world_id}/entities/types/{type_id}/fields", tags=["fields"]
)
