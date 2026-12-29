import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class MemberOut(BaseModel):
    user_id: uuid.UUID
    email: str
    display_name: str
    role: str
    joined_at: datetime


class MemberRoleUpdate(BaseModel):
    # owner is deliberately absent: a world has exactly one (worlds.owner_id),
    # and making someone else the owner is POST /worlds/{id}/transfer.
    role: Literal["editor", "viewer"]
