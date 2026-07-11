import httpx
from sqlalchemy import inspect
from sqlalchemy.ext.asyncio import AsyncEngine


async def test_migrations_create_core_tables(database_engine: AsyncEngine) -> None:
    async with database_engine.connect() as conn:
        tables = await conn.run_sync(lambda c: inspect(c).get_table_names())
    assert {"users", "sessions", "worlds", "world_members"} <= set(tables)


async def test_readyz_reports_ready(client: httpx.AsyncClient) -> None:
    resp = await client.get("/api/readyz")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ready"}
