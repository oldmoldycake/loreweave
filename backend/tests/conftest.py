import os
from contextlib import asynccontextmanager
from pathlib import Path

# Override with LOREWEAVE_TEST_DB_URL to run suites in parallel checkouts
# against the same Postgres server without database-name collisions.
TEST_DATABASE_URL = os.environ.get(
    "LOREWEAVE_TEST_DB_URL",
    "postgresql+asyncpg://loreweave:loreweave-dev-password@localhost:5432/loreweave_test",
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

APP_TABLES = [
    "users", "sessions", "worlds", "world_members",
    "entity_types", "entities", "tags", "entity_tags",
    "relationship_types", "relationships", "relationship_tags",
    "field_definitions", "entity_mentions",
]


def _run_upgrade(connection: Connection) -> None:
    cfg = AlembicConfig(str(BACKEND_DIR / "alembic.ini"))
    cfg.attributes["connection"] = connection
    command.upgrade(cfg, "head")


@pytest.fixture(scope="session")
async def database_engine() -> AsyncEngine:
    """Recreate the test database and bring it to alembic head."""
    base_url, db_name = TEST_DATABASE_URL.rsplit("/", 1)
    admin_engine = create_async_engine(f"{base_url}/postgres", isolation_level="AUTOCOMMIT")
    async with admin_engine.connect() as conn:
        await conn.execute(text(f'DROP DATABASE IF EXISTS "{db_name}"'))
        await conn.execute(text(f'CREATE DATABASE "{db_name}"'))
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


ANA_USER = {
    "email": "ana@example.com",
    "password": "correct horse battery",
    "display_name": "Ana",
}


@pytest.fixture
async def world(client):
    """A registered user (ANA_USER) with one world; returns the world JSON."""
    resp = await client.post("/api/auth/register", json=ANA_USER)
    assert resp.status_code == 201
    resp = await client.post("/api/worlds", json={"name": "Aria"})
    assert resp.status_code == 201
    return resp.json()
