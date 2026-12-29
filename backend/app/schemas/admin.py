import uuid
from datetime import datetime

from pydantic import BaseModel


class AdminUserOut(BaseModel):
    id: uuid.UUID
    email: str
    display_name: str
    is_admin: bool
    # False for an account that only signs in through SSO.
    has_password: bool
    owned_world_count: int
    created_at: datetime


class AdminUserUpdate(BaseModel):
    is_admin: bool


class ResetLinkOut(BaseModel):
    url: str


class ServerSettingsUpdate(BaseModel):
    # False: only people invited to a world can create an account.
    open_signup: bool
