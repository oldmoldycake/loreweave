import asyncio
import os
from collections.abc import Callable
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace

# Override with LOREWEAVE_TEST_DB_URL to run suites in parallel checkouts
# against the same Postgres server without database-name collisions.
TEST_DATABASE_URL = os.environ.get(
    "LOREWEAVE_TEST_DB_URL",
    "postgresql+asyncpg://loreweave:loreweave-dev-password@localhost:5432/loreweave_test",
)
os.environ["DATABASE_URL"] = TEST_DATABASE_URL

# The default `client`/`bob`/`world` fixtures build a fresh app (and fresh
# in-memory limiter) per test function, but several tests still legitimately
# fire more than auth_rate_limit_burst's worth of login/register calls at
# one client within a single test. Disable the credential-endpoint limiter
# for the default test app; tests/test_ratelimit.py builds its OWN app with
# a low limit (auth_limited_client) to exercise the real behavior.
os.environ.setdefault("AUTH_RATE_LIMIT_RPM", "0")

import httpx  # noqa: E402
import pytest  # noqa: E402
import structlog  # noqa: E402
from alembic.config import Config as AlembicConfig  # noqa: E402
from asgi_lifespan import LifespanManager  # noqa: E402
from sqlalchemy import Connection, Engine, event, text  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine  # noqa: E402

_configure_structlog = structlog.configure


def _configure_without_cache(**kwargs) -> None:
    """A logger kept from its first use writes past `capture_logs` once the
    next app has configured logging anew, so whether a test saw a line would
    depend on which tests ran before it."""
    _configure_structlog(**{**kwargs, "cache_logger_on_first_use": False})


# Ahead of the app import below, which already configures logging.
structlog.configure = _configure_without_cache

from alembic import command  # noqa: E402
from app.core import security  # noqa: E402
from app.main import create_app  # noqa: E402

BACKEND_DIR = Path(__file__).resolve().parent.parent

APP_TABLES = [
    "users",
    "sessions",
    "password_resets",
    "email_changes",
    "server_settings",
    "worlds",
    "world_members",
    "entity_types",
    "entities",
    "entity_versions",
    "tags",
    "entity_tags",
    "relationship_types",
    "relationships",
    "relationship_tags",
    "calendars",
    "calendar_eras",
    "calendar_months",
    "calendar_weekdays",
    "calendar_leap_rules",
    "field_definitions",
    "entity_mentions",
    "invitations",
    "media",
    "identities",
    "maps",
    "map_feature_groups",
    "map_features",
]


def upgrade_to(connection: Connection, revision: str) -> None:
    """For `run_sync`."""
    cfg = AlembicConfig(str(BACKEND_DIR / "alembic.ini"))
    cfg.attributes["connection"] = connection
    command.upgrade(cfg, revision)


async def _empty_database(url: str) -> AsyncEngine:
    """Recreated, without any tables."""
    base_url, db_name = url.rsplit("/", 1)
    admin_engine = create_async_engine(f"{base_url}/postgres", isolation_level="AUTOCOMMIT")
    async with admin_engine.connect() as conn:
        await conn.execute(text(f'DROP DATABASE IF EXISTS "{db_name}"'))
        await conn.execute(text(f'CREATE DATABASE "{db_name}"'))
    await admin_engine.dispose()
    return create_async_engine(url)


@pytest.fixture(scope="session")
async def database_engine() -> AsyncEngine:
    """Recreate the test database and bring it to alembic head."""
    engine = await _empty_database(TEST_DATABASE_URL)
    async with engine.begin() as conn:
        await conn.run_sync(upgrade_to, "head")
    yield engine
    await engine.dispose()


@pytest.fixture
async def migration_engine():
    """A database of its own, created empty: the shared one is already at head,
    so it can't exercise an upgrade path."""
    engine = await _empty_database(f"{TEST_DATABASE_URL}_migration")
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


@asynccontextmanager
async def rows_held(engine: AsyncEngine, statement: str, **params):
    """Keeps the rows that `statement` locks until the end of the block, so that
    requests sent inside meet for certain. Yields a function that waits until
    so many of them have to wait for a lock."""
    waiting = text(
        "SELECT count(*) FROM pg_stat_activity"
        " WHERE datname = current_database() AND wait_event_type = 'Lock'"
    )
    async with engine.connect() as watcher, engine.begin() as holder:
        await holder.execute(text(statement), params)

        async def until_waiting(requests: int) -> None:
            async with asyncio.timeout(5):
                while await watcher.scalar(waiting) < requests:
                    await watcher.rollback()  # or the same snapshot is read again
                    await asyncio.sleep(0.01)
            await watcher.rollback()

        yield until_waiting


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


BOB_USER = {
    "email": "bob@example.com",
    "password": "another fine passphrase",
    "display_name": "Bob",
}


@pytest.fixture
async def bob(database_engine: AsyncEngine):
    """A second account with its OWN cookie jar: yields (client, user_json).
    Sessions live in the DB, so two app instances share the login state."""
    async with app_client(headers=CSRF_HEADER) as c:
        resp = await c.post("/api/auth/register", json=BOB_USER)
        assert resp.status_code == 201
        yield c, resp.json()


@pytest.fixture
def grant_role(database_engine: AsyncEngine):
    """Direct-SQL membership grant. Burst tasks must not call a sibling's
    endpoints (the invitations API is Task 3) — v0.3/v0.4 precedent."""

    async def _grant(world_id: str, user_id: str, role: str) -> None:
        async with database_engine.begin() as conn:
            await conn.execute(
                text("INSERT INTO world_members (world_id, user_id, role) VALUES (:w, :u, :r)"),
                {"w": world_id, "u": user_id, "r": role},
            )

    return _grant


@pytest.fixture
async def jobs_recording_client(database_engine: AsyncEngine):
    """Like `client`, but the arq enqueue seam records instead of needing
    Redis: yields (client, recorded_jobs list of (job_name, *args))."""
    from app.services.jobs import get_enqueuer

    app = create_app()
    recorded: list[tuple] = []

    async def record(job_name: str, *args: object) -> bool:
        recorded.append((job_name, *args))
        return True  # shape parity with a successful real enqueue

    app.dependency_overrides[get_enqueuer] = lambda: record
    async with app_client(headers=CSRF_HEADER, app=app) as c:
        yield c, recorded


@pytest.fixture
async def anon(database_engine: AsyncEngine):
    """Unauthenticated client: no cookies, no CSRF header — mirrors how a
    public-page visitor hits the API. Own app instance, same pattern as
    `bob`; sessions and world data live in the DB, so this still sees
    whatever `client`/`world` committed."""
    async with app_client() as c:
        yield c


@pytest.fixture
def executed_sql():
    """Every statement sent to the database, as (sql, parameters), whichever
    app or engine sent it. Clear it right before the call under test."""
    statements: list[tuple[str, tuple]] = []

    def record(conn, cursor, statement, parameters, context, executemany) -> None:
        statements.append((statement, parameters))

    event.listen(Engine, "before_cursor_execute", record)
    yield statements
    event.remove(Engine, "before_cursor_execute", record)


@pytest.fixture
def before_hashing(monkeypatch):
    """A function that takes what to do ahead of each argon2 call from then on,
    wherever that call runs."""
    hasher = security._hasher

    def _before(action: Callable[[], object]) -> None:
        def hash(password: str) -> str:
            action()
            return hasher.hash(password)

        def verify(password_hash: str, password: str) -> bool:
            action()
            return hasher.verify(password_hash, password)

        monkeypatch.setattr(security, "_hasher", SimpleNamespace(hash=hash, verify=verify))

    return _before


@pytest.fixture
def active_eras(database_engine: AsyncEngine):
    """abbreviation -> era-id (str) for a world's ACTIVE calendar, by direct
    SQL — sibling tasks must not call the calendars API (Task 3's endpoint),
    same precedent as grant_role."""

    async def _eras(world_id: str) -> dict[str, str]:
        async with database_engine.connect() as conn:
            rows = (
                await conn.execute(
                    text(
                        "SELECT e.abbreviation, e.id FROM calendar_eras e"
                        " JOIN calendars c ON c.id = e.calendar_id"
                        " WHERE c.world_id = :w AND c.is_active"
                    ),
                    {"w": world_id},
                )
            ).all()
        return {abbr: str(era_id) for abbr, era_id in rows}

    return _eras
