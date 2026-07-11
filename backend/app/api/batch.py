from fastapi import APIRouter

router = APIRouter(prefix="/worlds/{world_id}/entities/batch", tags=["batch"])
