from fastapi import APIRouter

router = APIRouter(
    prefix="/worlds/{world_id}/relationships/types", tags=["relationships"]
)
