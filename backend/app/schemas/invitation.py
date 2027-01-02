import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr


class InvitationCreate(BaseModel):
    email: EmailStr
    role: Literal["editor", "viewer"]  # owner is never grantable


class InvitationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    role: str
    expires_at: datetime
    created_at: datetime


class InvitationCreated(InvitationOut):
    # The raw token and join URL appear here and NOWHERE else — show-once.
    token: str
    join_url: str
    email_sent: bool


class InvitationToken(BaseModel):
    token: str


class InvitationPreview(BaseModel):
    world_name: str
    role: str
    inviter_display_name: str
    # Masked ('f…@shire.me'): the public endpoint never leaks the address.
    email_hint: str


class InvitationAccepted(BaseModel):
    world_id: uuid.UUID
