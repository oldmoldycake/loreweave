import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.services.auth import SignUp


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=1, max_length=120)
    # The token of an invitation, for when only invited people can sign up.
    invitation: str | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


class PasswordForgotten(BaseModel):
    email: EmailStr


class PasswordResetRequest(BaseModel):
    token: str
    new_password: str = Field(min_length=8, max_length=128)


class AccountDelete(BaseModel):
    # Required if the account has a password to sign in with.
    password: str | None = None


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    display_name: str
    is_admin: bool
    # False for an account that only signs in through SSO.
    has_password: bool
    created_at: datetime


class OidcConfigOut(BaseModel):
    enabled: bool
    provider_name: str


class AuthConfigOut(BaseModel):
    password_auth: bool
    # Who can create an account with a password: everyone, only people with an
    # invitation to a world, or nobody.
    sign_up: SignUp
    # Whether a forgotten password can be reset by email.
    password_reset_email: bool
    oidc: OidcConfigOut
