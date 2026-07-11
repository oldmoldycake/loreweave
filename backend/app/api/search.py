from fastapi import APIRouter

router = APIRouter(prefix="/worlds/{world_id}/search", tags=["search"])
