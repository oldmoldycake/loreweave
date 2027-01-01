from typing import Annotated

import httpx
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
    status,
)
from fastapi.responses import RedirectResponse
from joserfc.errors import JoseError

from app.core.config import Settings, get_settings
from app.deps import SESSION_COOKIE, CurrentUser, DbSession
from app.schemas.auth import (
    AccountDelete,
    AuthConfigOut,
    EmailChangeOut,
    EmailChangeRequest,
    EmailConfirm,
    LoginRequest,
    OidcConfigOut,
    PasswordChange,
    PasswordForgotten,
    PasswordResetRequest,
    ProfileUpdate,
    RegisterRequest,
    UserOut,
)
from app.services import auth as auth_service
from app.services import oidc as oidc_service
from app.services.email import (
    EmailSender,
    get_address_changed_email_sender,
    get_confirm_address_email_sender,
    get_reset_email_sender,
)
from app.services.invitations import get_valid_invitation

router = APIRouter(prefix="/auth", tags=["auth"])

AppSettings = Annotated[Settings, Depends(get_settings)]


def _set_session_cookie(response: Response, token: str, settings: Settings) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=settings.session_ttl_days * 86400,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest, response: Response, db: DbSession, settings: AppSettings
) -> UserOut:
    if not settings.password_auth_enabled:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Password auth is disabled")
    sign_up = await auth_service.sign_up(db, settings)
    if sign_up == "off":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Registration is disabled")
    if sign_up == "invited" and (
        payload.invitation is None or await get_valid_invitation(db, payload.invitation) is None
    ):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "You need an invitation to create an account here"
        )
    try:
        user = await auth_service.register_user(
            db,
            email=payload.email,
            password=payload.password,
            display_name=payload.display_name,
        )
    except auth_service.EmailAlreadyRegisteredError:
        raise HTTPException(status.HTTP_409_CONFLICT, "Email is already registered") from None

    try:
        token = await auth_service.create_session(
            db, user, ttl_days=settings.session_ttl_days, verified_hash=user.password_hash
        )
    except auth_service.PasswordChangedError:
        # A first SSO sign-in with this address has just removed the password.
        provider = settings.oidc_provider_name
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            f"This account has just switched to {provider}; log in with that",
        ) from None
    _set_session_cookie(response, token, settings)
    return UserOut.model_validate(user)


@router.post("/login")
async def login(
    payload: LoginRequest, response: Response, db: DbSession, settings: AppSettings
) -> UserOut:
    if not settings.password_auth_enabled:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Password auth is disabled")
    user = await auth_service.authenticate(db, email=payload.email, password=payload.password)
    wrong = HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")
    if user is None:
        raise wrong
    try:
        token = await auth_service.create_session(
            db, user, ttl_days=settings.session_ttl_days, verified_hash=user.password_hash
        )
    except auth_service.PasswordChangedError:
        raise wrong from None
    _set_session_cookie(response, token, settings)
    return UserOut.model_validate(user)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(request: Request, response: Response, db: DbSession) -> None:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        await auth_service.revoke_session(db, token)
    response.delete_cookie(SESSION_COOKIE, path="/")


@router.get("/me")
async def me(user: CurrentUser) -> UserOut:
    return UserOut.model_validate(user)


@router.patch("/me")
async def update_me(payload: ProfileUpdate, user: CurrentUser, db: DbSession) -> UserOut:
    await auth_service.set_display_name(db, user, payload.display_name)
    return UserOut.model_validate(user)


def _require_email_change(settings: Settings) -> auth_service.EmailChangeMode:
    mode = auth_service.email_change_mode(settings)
    if mode == "off":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Email addresses can't be changed on this server"
        )
    return mode


@router.post("/email")
async def change_email(
    payload: EmailChangeRequest,
    user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
    background: BackgroundTasks,
    send_email: Annotated[EmailSender, Depends(get_confirm_address_email_sender)],
) -> EmailChangeOut:
    mode = _require_email_change(settings)
    if user.password_hash is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This account has no password")
    try:
        await auth_service.check_password(db, user, payload.password)
        await auth_service.lock_verified(db, user, user.password_hash)
    except auth_service.WrongPasswordError:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "That isn't your password") from None
    if await auth_service.is_email_taken(db, payload.email):
        raise HTTPException(status.HTTP_409_CONFLICT, "Email is already registered")
    if mode == "by_link":
        token = await auth_service.create_email_change(db, user, payload.email)
        confirm_url = auth_service.email_change_url(settings.app_base_url, token)
        background.add_task(send_email, settings, to=payload.email, confirm_url=confirm_url)
        return EmailChangeOut(email_sent=True)
    try:
        await auth_service.set_email(db, user, payload.email)
    except auth_service.EmailAlreadyRegisteredError:
        raise HTTPException(status.HTTP_409_CONFLICT, "Email is already registered") from None
    return EmailChangeOut(email_sent=False)


@router.post("/email/confirm")
async def confirm_email(
    payload: EmailConfirm,
    user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
    background: BackgroundTasks,
    send_email: Annotated[EmailSender, Depends(get_address_changed_email_sender)],
) -> UserOut:
    _require_email_change(settings)
    old_email = user.email
    try:
        confirmed = await auth_service.confirm_email_change(db, user, payload.token)
    except auth_service.EmailAlreadyRegisteredError:
        raise HTTPException(status.HTTP_409_CONFLICT, "Email is already registered") from None
    if not confirmed:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "This link has expired, was already used, or is for another account",
        )
    background.add_task(send_email, settings, to=old_email)
    return UserOut.model_validate(user)


def _can_email_resets(settings: Settings) -> bool:
    return settings.password_auth_enabled and settings.smtp_host is not None


@router.post("/password", status_code=status.HTTP_204_NO_CONTENT)
async def change_password(
    payload: PasswordChange,
    request: Request,
    user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
) -> None:
    if not settings.password_auth_enabled:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Password auth is disabled")
    if user.password_hash is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This account has no password")
    try:
        await auth_service.check_password(db, user, payload.current_password)
        await auth_service.change_password(
            db,
            user,
            payload.new_password,
            verified_hash=user.password_hash,
            keep_session=request.cookies.get(SESSION_COOKIE),
        )
    except auth_service.WrongPasswordError:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "That isn't your current password") from None


@router.post("/password/forgot", status_code=status.HTTP_204_NO_CONTENT)
async def forgot_password(
    payload: PasswordForgotten,
    db: DbSession,
    settings: AppSettings,
    background: BackgroundTasks,
    send_email: Annotated[EmailSender, Depends(get_reset_email_sender)],
) -> None:
    """Answers the same whether or not the address has an account."""
    if not _can_email_resets(settings):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This server can't send reset emails")
    user = await auth_service.find_user_to_email_reset(db, payload.email)
    if user is None:
        return
    email = user.email  # the commit below expires `user`
    token = await auth_service.create_password_reset(db, user)
    reset_url = auth_service.password_reset_url(settings.app_base_url, token)
    background.add_task(send_email, settings, to=email, reset_url=reset_url)


@router.post("/password/reset", status_code=status.HTTP_204_NO_CONTENT)
async def reset_password(
    payload: PasswordResetRequest, db: DbSession, settings: AppSettings
) -> None:
    if not settings.password_auth_enabled:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Password auth is disabled")
    if not await auth_service.reset_password(db, payload.token, payload.new_password):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "This link has expired or was already used"
        )


@router.post("/delete-account", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(
    payload: AccountDelete,
    request: Request,
    response: Response,
    user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
) -> None:
    try:
        if settings.password_auth_enabled and user.password_hash is not None:
            await auth_service.check_password(db, user, payload.password or "")
        await auth_service.delete_own_account(
            db,
            user,
            verified_hash=user.password_hash,
            session_token=request.cookies[SESSION_COOKIE],
        )
    except auth_service.WrongPasswordError:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "That isn't your password") from None
    except auth_service.SessionEndedError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated") from None
    except auth_service.OwnsWorldsError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Hand over or delete the worlds you own first"
        ) from None
    except auth_service.OnlyAdminError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Make someone else an admin first, on the admin page"
        ) from None
    response.delete_cookie(SESSION_COOKIE, path="/")


@router.get("/config")
async def get_auth_config(db: DbSession, settings: AppSettings) -> AuthConfigOut:
    """Public: the login page must know which flows exist BEFORE auth."""
    return AuthConfigOut(
        password_auth=settings.password_auth_enabled,
        sign_up=await auth_service.sign_up(db, settings),
        password_reset_email=_can_email_resets(settings),
        email_change=auth_service.email_change_mode(settings),
        oidc=OidcConfigOut(
            enabled=settings.oidc_enabled,
            provider_name=settings.oidc_provider_name,
        ),
    )


def _require_oidc(settings: Settings) -> None:
    if not settings.oidc_enabled:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")


def _safe_next_path(candidate: str | None) -> str | None:
    """Only a same-origin relative path survives (no open redirect).

    Rejects absolute URLs, protocol-relative `//host` paths, and the
    backslash variant `/\\host` — browsers normalize `\\` to `/` for special
    schemes (http/https), so `/\\evil.com` can behave as `//evil.com` even
    though it passes a naive `startswith("//")` check.
    """
    if not candidate or "\\" in candidate:
        return None
    if candidate.startswith("/") and not candidate.startswith("//"):
        return candidate
    return None


@router.get("/oidc/login")
async def oidc_login(
    request: Request,
    settings: AppSettings,
    next_url: Annotated[str | None, Query(alias="next")] = None,
):
    _require_oidc(settings)
    # Handshake-only use of request.session (see main.py): Authlib stores
    # state/nonce; we stash a VALIDATED relative next-path.
    safe_next = _safe_next_path(next_url)
    if safe_next:
        request.session["post_login_next"] = safe_next
    # Browser-facing redirect_uri: the backend's own host is
    # compose-internal, so request.url_for would hand the IdP a dead URL.
    redirect_uri = f"{settings.app_base_url.rstrip('/')}/api/auth/oidc/callback"
    client = oidc_service.get_oidc_client(settings)
    try:
        return await client.authorize_redirect(request, redirect_uri)
    except (httpx.HTTPError, ValueError):
        # The provider's settings are fetched from it on the first sign-in.
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, "OIDC error: identity provider can't be reached"
        ) from None


@router.get("/oidc/callback")
async def oidc_callback(request: Request, settings: AppSettings, db: DbSession) -> RedirectResponse:
    from authlib.integrations.starlette_client import OAuthError

    _require_oidc(settings)
    client = oidc_service.get_oidc_client(settings)
    try:
        token = await client.authorize_access_token(request)
        claims = token.get("userinfo")
        if claims is None:  # provider without id_token claims: ask userinfo
            claims = await client.userinfo(token=token)
    except (OAuthError, JoseError) as exc:
        # JoseError: the ID token is forged, expired or meant for someone else.
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"OIDC error: {exc.error}") from None
    except httpx.HTTPError:
        # Authlib's userinfo() raises httpx errors (raise_for_status /
        # network failures), NOT OAuthError — same controlled 400 path.
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "OIDC error: identity provider request failed",
        ) from None
    except ValueError:
        # A 200 response with a non-JSON body makes Authlib's resp.json()
        # raise json.JSONDecodeError (a ValueError subclass) — NOT
        # httpx.HTTPError and NOT OAuthError — same controlled 400 path.
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "OIDC error: identity provider returned malformed data",
        ) from None
    if "sub" not in claims:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "OIDC userinfo lacked a subject")
    try:
        user = await oidc_service.resolve_oidc_user(
            db,
            issuer=str(claims.get("iss") or settings.oidc_issuer),
            subject=str(claims["sub"]),
            email=claims.get("email"),
            email_verified=oidc_service.email_verified_claim(claims.get("email_verified")),
            display_name=str(claims.get("name") or claims.get("preferred_username") or ""),
        )
    except oidc_service.OidcAccountError as exc:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(exc)) from None
    except oidc_service.OidcIdentityRaceError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from None
    # The SAME opaque cookie session as password login.
    session_token = await auth_service.create_session(db, user, ttl_days=settings.session_ttl_days)
    next_path = request.session.pop("post_login_next", "/")
    response = RedirectResponse(next_path)
    _set_session_cookie(response, session_token, settings)
    return response
