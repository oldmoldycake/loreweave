from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    secret_key: str = "dev-only-change-me"
    registration_enabled: bool = True
    log_level: str = "info"

    session_ttl_days: int = 30
    cookie_secure: bool = False

    database_url: str = (
        "postgresql+asyncpg://loreweave:loreweave-dev-password@localhost:5432/loreweave"
    )

    s3_endpoint_url: str = "http://localhost:9000"
    s3_access_key: str = "loreweave"
    s3_secret_key: str = "loreweave-dev-secret"
    s3_bucket: str = "loreweave-media"
    s3_region: str = "us-east-1"

    # Background jobs (arq). The API only ENQUEUES — it boots fine without
    # Redis; the worker process (app/worker.py) consumes the queue.
    redis_url: str = "redis://localhost:6379/0"
    # Used if the address above has no password in it. Empty means none.
    redis_password: str = ""

    # Browser-facing base URL: join links and the OIDC redirect_uri are built
    # from it (the backend's own host/port is compose-internal).
    app_base_url: str = "http://localhost:5173"

    invitation_ttl_days: int = 7
    # Invitations one account can have emailed: this many at once, and then as
    # many again over each hour. Without SMTP none are, so none count. 0 disables.
    invitation_emails_per_hour: int = 20

    media_max_bytes: int = 20 * 1024 * 1024  # 20 MiB

    # v1.9 maps: world map images run far bigger than entity media —
    # Wonderdraft/Inkarnate PNG exports are commonly tens of MB.
    map_max_bytes: int = 50 * 1024 * 1024  # 50 MiB
    # Display rendition cap (longest side, px): what browsers actually load.
    # The original stays in storage untouched.
    map_render_max_px: int = 4096
    # Hard per-side dimension guard for uploaded originals.
    map_max_px: int = 16384

    # A world file being imported: every image of the world, plus its text.
    world_import_max_bytes: int = 1024 * 1024 * 1024  # 1 GiB

    # Rate limit for the unauthenticated /api/public/* surface (token bucket
    # per client IP). rpm=0 disables. Burst = bucket capacity.
    public_rate_limit_rpm: int = 240
    public_rate_limit_burst: int = 40

    # Separate, larger bucket for the public media sub-surface (thumb/file
    # streaming under /api/public/*/media/*). A single browse page can fire
    # dozens of <img> requests for thumbnails, which would otherwise drain
    # the bucket above and 429 a legitimate visitor's images. rpm=0 means
    # media requests aren't limited at all (the bucket above still applies
    # to everything else); it has no effect when public_rate_limit_rpm is 0
    # — that still disables the whole middleware, media bucket included.
    public_media_rate_limit_rpm: int = 1200
    public_media_rate_limit_burst: int = 200

    # The credential endpoints (_AUTH_LIMITED_PATHS in app/main.py). Tighter
    # than the public browse bucket: these are brute-force targets, and each
    # miss costs a full argon2 verify. 0 disables.
    auth_rate_limit_rpm: int = 30
    auth_rate_limit_burst: int = 10

    # How many of our own reverse proxies a request passes through, which is
    # how many entries at the end of X-Forwarded-For the limits above believe.
    # Too high lets callers forge their address and dodge the limits; too low
    # makes everyone behind a proxy share one bucket. 0 ignores the header.
    trusted_proxy_count: int = 1

    # Optional SMTP for invitation emails. Unset host = disabled; the UI
    # copy-link flow is the delivery mechanism then.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str | None = None

    # Optional OIDC SSO (Authlib). password-only / SSO-only / both are all
    # valid combinations of these two flags.
    oidc_enabled: bool = False
    oidc_issuer: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: str = ""
    oidc_provider_name: str = "SSO"
    password_auth_enabled: bool = True

    @field_validator("smtp_host", "smtp_user", "smtp_password", "smtp_from", mode="before")
    @classmethod
    def _empty_env_is_none(cls, value: object) -> object:
        return None if isinstance(value, str) and value.strip() == "" else value


@lru_cache
def get_settings() -> Settings:
    return Settings()
