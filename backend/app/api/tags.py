from fastapi import APIRouter

router = APIRouter(prefix="/worlds/{world_id}", tags=["tags"])
