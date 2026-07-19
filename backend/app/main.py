from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import structlog
from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.middleware.sessions import SessionMiddleware

from app.api import api_router
from app.core.config import Settings, get_settings
from app.core.logging import configure_logging
from app.core.ratelimit import TokenBucketLimiter

log = structlog.get_logger()

_DEV_SECRET = "dev-only-change-me"

_PUBLIC_PREFIX = "/api/public/"


def _is_public_media_path(path: str) -> bool:
    """True for the two media-streaming routes in app/api/public.py —
    `/{world_slug}/media/{media_id}/file` and `/{world_slug}/media/{media_id}/thumb`
    — given a path already known to start with `_PUBLIC_PREFIX`.

    World/entity/media identifiers are all single path segments (routing
    never lets them contain '/'), so the only place "media" can legitimately
    appear as its own segment is the fixed literal in those two routes,
    immediately after the world_slug segment. Checking that specific
    position (rather than a bare "/media/" substring test) avoids a false
    positive for a world whose slug happens to BE "media" — e.g.
    "/api/public/media/entities" (listing that world's entities) must not
    be misclassified as a media request."""
    _, _, remainder = path.removeprefix(_PUBLIC_PREFIX).partition("/")
    return remainder.startswith("media/")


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

    if settings.public_rate_limit_rpm > 0:
        limiter = TokenBucketLimiter(
            capacity=settings.public_rate_limit_burst,
            refill_per_sec=settings.public_rate_limit_rpm / 60.0,
        )
        # A separate, larger bucket for the media sub-surface (thumb/file
        # streaming) — a single public browse page can fire up to PAGE_SIZE
        # <img> requests for thumbnails, and the graph tab dozens more, which
        # would otherwise drain the bucket above and silently 429 a
        # legitimate visitor's images. media rpm=0 means media requests
        # aren't limited at all; it's independent of the rpm=0 check above,
        # which disables this whole middleware (media bucket included).
        media_limiter = (
            TokenBucketLimiter(
                capacity=settings.public_media_rate_limit_burst,
                refill_per_sec=settings.public_media_rate_limit_rpm / 60.0,
            )
            if settings.public_media_rate_limit_rpm > 0
            else None
        )

        @app.middleware("http")
        async def public_rate_limit(request: Request, call_next):
            if request.url.path.startswith(_PUBLIC_PREFIX):
                # In compose, every request is proxied through the frontend
                # nginx, so the first X-Forwarded-For hop is trustworthy —
                # the backend port is loopback-published, so a spoofed XFF
                # only lets a caller throttle themselves harder. In Helm,
                # the Ingress routes /api directly to the backend Service
                # (frontend nginx is never in that path — see
                # deploy/helm/loreweave/templates/ingress.yaml); there, XFF
                # trust depends on the cluster's ingress controller
                # setting/sanitizing the header (see the chart README).
                fwd = request.headers.get("x-forwarded-for")
                key = (
                    fwd.split(",")[0].strip()
                    if fwd
                    else (request.client.host if request.client else "unknown")
                )
                active_limiter = (
                    media_limiter if _is_public_media_path(request.url.path) else limiter
                )
                # media_limiter is None when media rpm=0: media requests skip
                # the check entirely — never counted against the main bucket.
                if active_limiter is not None and not active_limiter.allow(key):
                    return JSONResponse(
                        {"detail": "Too many requests"},
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        headers={"Retry-After": "10"},
                    )
            return await call_next(request)

    app.include_router(api_router, prefix="/api")
    return app


app = create_app()
