from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from joserfc.errors import JoseError

from app.core.config import Settings, get_settings
from app.deps import SESSION_COOKIE, CurrentUser, DbSession
from app.schemas.auth import (
    AuthConfigOut,
    LoginRequest,
    OidcConfigOut,
    RegisterRequest,
    UserOut,
)
from app.services import auth as auth_service
from app.services import oidc as oidc_service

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
    if not settings.registration_enabled:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Registration is disabled")
    try:
        user = await auth_service.register_user(
            db,
            email=payload.email,
            password=payload.password,
            display_name=payload.display_name,
        )
    except auth_service.EmailAlreadyRegisteredError:
        raise HTTPException(status.HTTP_409_CONFLICT, "Email is already registered") from None

    token = await auth_service.create_session(db, user, ttl_days=settings.session_ttl_days)
    _set_session_cookie(response, token, settings)
    return UserOut.model_validate(user)


@router.post("/login")
async def login(
    payload: LoginRequest, response: Response, db: DbSession, settings: AppSettings
) -> UserOut:
    if not settings.password_auth_enabled:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Password auth is disabled")
    user = await auth_service.authenticate(db, email=payload.email, password=payload.password)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")

    token = await auth_service.create_session(db, user, ttl_days=settings.session_ttl_days)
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


@router.get("/config")
async def get_auth_config(settings: AppSettings) -> AuthConfigOut:
    """Public: the login page must know which flows exist BEFORE auth."""
    return AuthConfigOut(
        password_auth=settings.password_auth_enabled,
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
