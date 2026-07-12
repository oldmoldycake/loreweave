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
    # owner is deliberately absent: the single-owner model has exactly one
    # owner (worlds.owner_id), granted at world creation, never reassigned.
    role: Literal["editor", "viewer"]
