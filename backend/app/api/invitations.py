from fastapi import APIRouter

router = APIRouter(prefix="/worlds/{world_id}/invitations", tags=["invitations"])
# Token-holder endpoints (preview/accept): OUTSIDE the world-access seam by
# design — possession of a valid unexpired token is the authorization.
public_router = APIRouter(prefix="/invitations", tags=["invitations"])
