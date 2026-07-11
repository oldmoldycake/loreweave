from functools import lru_cache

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


@lru_cache
def get_settings() -> Settings:
    return Settings()
