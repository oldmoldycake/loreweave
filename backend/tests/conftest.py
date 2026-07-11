import os
from contextlib import asynccontextmanager
from pathlib import Path

TEST_DATABASE_URL = (
    "postgresql+asyncpg://loreweave:loreweave-dev-password@localhost:5432/loreweave_test"
)
os.environ["DATABASE_URL"] = TEST_DATABASE_URL

import httpx  # noqa: E402
import pytest  # noqa: E402
from alembic.config import Config as AlembicConfig  # noqa: E402
from asgi_lifespan import LifespanManager  # noqa: E402
from sqlalchemy import Connection, text  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine  # noqa: E402

from alembic import command  # noqa: E402
from app.main import create_app  # noqa: E402

BACKEND_DIR = Path(__file__).resolve().parent.parent

APP_TABLES = ["users", "sessions", "worlds", "world_members"]


def _run_upgrade(connection: Connection) -> None:
    cfg = AlembicConfig(str(BACKEND_DIR / "alembic.ini"))
    cfg.attributes["connection"] = connection
    command.upgrade(cfg, "head")


@pytest.fixture(scope="session")
async def database_engine() -> AsyncEngine:
    """Recreate the test database and bring it to alembic head."""
    admin_url = TEST_DATABASE_URL.rsplit("/", 1)[0] + "/postgres"
    admin_engine = create_async_engine(admin_url, isolation_level="AUTOCOMMIT")
    async with admin_engine.connect() as conn:
        await conn.execute(text("DROP DATABASE IF EXISTS loreweave_test"))
        await conn.execute(text("CREATE DATABASE loreweave_test"))
    await admin_engine.dispose()

    engine = create_async_engine(TEST_DATABASE_URL)
    async with engine.begin() as conn:
        await conn.run_sync(_run_upgrade)
    yield engine
    await engine.dispose()


@pytest.fixture(autouse=True)
async def _clean_tables(database_engine: AsyncEngine):
    yield
    async with database_engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE TABLE {', '.join(APP_TABLES)} CASCADE"))


CSRF_HEADER = {"X-Requested-With": "XMLHttpRequest"}


@asynccontextmanager
async def app_client(headers: dict[str, str] | None = None, app=None):
    app = app or create_app()
    async with LifespanManager(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test", headers=headers
        ) as c:
            yield c


@pytest.fixture
async def client(database_engine: AsyncEngine):
    async with app_client(headers=CSRF_HEADER) as c:
        yield c
