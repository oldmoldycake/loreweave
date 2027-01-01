from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import structlog
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.middleware.sessions import SessionMiddleware

from app.api import api_router
from app.core.bodylimit import BodyLimitMiddleware
from app.core.compress import CompressMiddleware
from app.core.config import Settings, get_settings
from app.core.logging import configure_logging
from app.core.ratelimit import TokenBucketLimiter, client_key
from app.core.securityheaders import SecurityHeadersMiddleware
from app.spa import mount_spa

log = structlog.get_logger()

_DEV_SECRET = "dev-only-change-me"

_PUBLIC_PREFIX = "/api/public/"

# The credential endpoints (app/api/auth.py's router is mounted at /api/auth).
# Login is a brute-force target, as are the three that ask for the current
# password; register is account-flooding, and a forgotten password sends mail.
# None lives under _PUBLIC_PREFIX, so they need their own check in the
# rate-limit middleware below.
_AUTH_LIMITED_PATHS = (
    "/api/auth/login",
    "/api/auth/register",
    "/api/auth/password",
    "/api/auth/email",
    "/api/auth/password/forgot",
    "/api/auth/password/reset",
    "/api/auth/delete-account",
)


def _is_public_media_path(path: str) -> bool:
    """True for the image-streaming routes in app/api/public.py — entity
    media (`/{world_slug}/media/{media_id}/file|thumb`), map images
    (`/{world_slug}/maps/{map_id}/render|thumb`) and the world cover
    (`/{world_slug}/cover[/thumb]`) — given a path already known to start
    with _PUBLIC_PREFIX.

    Identifiers are single path segments (routing never lets them contain
    '/'), so checking the exact segment POSITIONS avoids misclassifying a
    world whose slug happens to be "media", "maps" or "cover"."""
    _, _, remainder = path.removeprefix(_PUBLIC_PREFIX).partition("/")
    if remainder.startswith("media/"):
        return True
    parts = remainder.split("/")
    # World cover: the image resource is the first segment under the world
    # slug (cover or cover/thumb), so an exact first-segment match is enough.
    if parts[0] == "cover":
        return True
    return len(parts) == 3 and parts[0] == "maps" and parts[2] in ("render", "thumb")


def warn_if_insecure_config(settings: Settings) -> bool:
    """OIDC signs its state/nonce cookie with SECRET_KEY; the shipped dev
    default makes that signature forgeable. Warn loudly at startup.
    Returns True if a warning was emitted (unit-testable without an app)."""
    if settings.oidc_enabled and settings.secret_key == _DEV_SECRET:
        log.warning(
            "secret_key_is_dev_default",
            hint="Set SECRET_KEY before enabling OIDC — the OIDC state cookie is signed with it.",
        )
        return True
    return False


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    engine = create_async_engine(settings.database_url)
    app.state.engine = engine
    app.state.sessionmaker = async_sessionmaker(engine, expire_on_commit=False)
    yield
    await engine.dispose()
    arq_pool = getattr(app.state, "arq_pool", None)
    if arq_pool is not None:  # created lazily by app/services/jobs.py
        await arq_pool.aclose()


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)
    warn_if_insecure_config(settings)

    app = FastAPI(
        lifespan=lifespan,
        title="Loreweave",
        version="0.1.0",
        openapi_url="/api/openapi.json",
        docs_url="/api/docs",
        # Clean operation ids ("login", "list_worlds") → clean generated
        # client names. Route function names must stay globally unique.
        generate_unique_id_function=lambda route: route.name,
    )

    # Added first, which makes it innermost; it has to be (see its docstring).
    app.add_middleware(BodyLimitMiddleware)

    # Next, so that it's inside the layers below: those pass responses on as
    # streams, which hides that a small one isn't worth compressing.
    app.add_middleware(CompressMiddleware)

    # HANDSHAKE-ONLY session (signed cookie, itsdangerous): Authlib stores
    # its OIDC state/nonce here between /oidc/login and /oidc/callback, plus
    # our post-login redirect hint. App auth stays on the opaque
    # loreweave_session cookie — nothing else reads or writes
    # request.session.
    app.add_middleware(
        SessionMiddleware,
        secret_key=settings.secret_key,
        same_site="lax",
        https_only=settings.cookie_secure,
    )

    @app.middleware("http")
    async def csrf_protect(request: Request, call_next):
        # Cookie auth + SameSite=Lax covers top-level navigation; requiring a
        # custom header on mutations blocks cross-site form posts entirely.
        if request.method not in ("GET", "HEAD", "OPTIONS") and not request.headers.get(
            "x-requested-with"
        ):
            return JSONResponse(
                {"detail": "Missing X-Requested-With header"},
                status_code=status.HTTP_403_FORBIDDEN,
            )
        return await call_next(request)

    limiter = (
        TokenBucketLimiter(
            capacity=settings.public_rate_limit_burst,
            refill_per_sec=settings.public_rate_limit_rpm / 60.0,
        )
        if settings.public_rate_limit_rpm > 0
        else None
    )
    # A separate, larger bucket for the media sub-surface (thumb/file
    # streaming) — a single public browse page can fire up to PAGE_SIZE
    # <img> requests for thumbnails, and the graph tab dozens more, which
    # would otherwise drain the bucket above and silently 429 a legitimate
    # visitor's images. media rpm=0 means media requests aren't limited at
    # all; it's independent of the rpm=0 check on the main bucket. Public
    # rpm=0 disables the whole public-prefix branch below, media bucket
    # included, so media_limiter is only ever built alongside `limiter`.
    media_limiter = (
        TokenBucketLimiter(
            capacity=settings.public_media_rate_limit_burst,
            refill_per_sec=settings.public_media_rate_limit_rpm / 60.0,
        )
        if settings.public_rate_limit_rpm > 0 and settings.public_media_rate_limit_rpm > 0
        else None
    )
    # Separate, tighter bucket for the credential endpoints (see
    # _AUTH_LIMITED_PATHS) — independent of the public-prefix settings above,
    # so it stays active even if public browsing is unlimited (or vice versa).
    # 0 disables.
    auth_limiter = (
        TokenBucketLimiter(
            capacity=settings.auth_rate_limit_burst,
            refill_per_sec=settings.auth_rate_limit_rpm / 60.0,
        )
        if settings.auth_rate_limit_rpm > 0
        else None
    )

    # Invitation emails go to any address the sender likes, so this one counts
    # per account. Only the route knows who that is and whether an email goes out
    # (api/invitations.py). 0 disables.
    app.state.invitation_email_limiter = (
        TokenBucketLimiter(
            capacity=settings.invitation_emails_per_hour,
            refill_per_sec=settings.invitation_emails_per_hour / 3600.0,
        )
        if settings.invitation_emails_per_hour > 0
        else None
    )

    if limiter is not None or auth_limiter is not None:

        @app.middleware("http")
        async def rate_limit(request: Request, call_next):
            if (
                request.method == "POST"
                and request.url.path in _AUTH_LIMITED_PATHS
                and auth_limiter is not None
                and not auth_limiter.allow(client_key(request, settings.trusted_proxy_count))
            ):
                return JSONResponse(
                    {"detail": "Too many attempts — try again shortly"},
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    headers={"Retry-After": "10"},
                )

            if limiter is not None and request.url.path.startswith(_PUBLIC_PREFIX):
                active_limiter = (
                    media_limiter if _is_public_media_path(request.url.path) else limiter
                )
                # media_limiter is None when media rpm=0: media requests skip
                # the check entirely — never counted against the main bucket.
                if active_limiter is not None and not active_limiter.allow(
                    client_key(request, settings.trusted_proxy_count)
                ):
                    return JSONResponse(
                        {"detail": "Too many requests"},
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        headers={"Retry-After": "10"},
                    )
            return await call_next(request)

    # What storage calls raise when there's no answer, and when it's a refusal.
    # Routes deal with what they expect, such as a missing image; what gets here
    # means that storage is down or set up wrong.
    @app.exception_handler(BotoCoreError)
    @app.exception_handler(ClientError)
    async def storage_failed(request: Request, exc: Exception) -> JSONResponse:
        log.error("storage_failed", error=str(exc))
        return JSONResponse(
            {"detail": "The image storage isn't answering"},
            status_code=status.HTTP_502_BAD_GATEWAY,
        )

    app.include_router(api_router, prefix="/api")

    # Single-image mode: serve the baked SPA build when present. Absent in
    # local dev (Vite serves the SPA and proxies /api), so this is a no-op.
    static_dir = Path(__file__).resolve().parent / "static"
    index = static_dir / "index.html"
    page = index.read_text(encoding="utf-8") if index.is_file() else ""
    if page:
        mount_spa(app, static_dir)

    # Added last, which makes it outermost, so that refusals get them as well.
    app.add_middleware(SecurityHeadersMiddleware, page=page)
    return app


app = create_app()
