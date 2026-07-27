"""The map_pins -> map_features data migration, exercised end to end on a
throwaway database: `?pin=` deep links in the wild carry pin ids, so the copy
MUST preserve them (spec section 1, Migration)."""

import uuid

import pytest
from alembic.config import Config as AlembicConfig
from sqlalchemy import Connection, text
from sqlalchemy.ext.asyncio import create_async_engine

from alembic import command
from tests.conftest import BACKEND_DIR, TEST_DATABASE_URL

# The real pre-2.0 head. The design spec says fdf026b7e3fe, but that revision
# sits early in the chain (4b5a3d1bd519 -> fdf026b7e3fe) and predates map_pins
# entirely; `alembic heads` reports 406b456e9569 (world cover fields).
PRE_2_0_HEAD = "406b456e9569"


def _upgrade_to(connection: Connection, revision: str) -> None:
    cfg = AlembicConfig(str(BACKEND_DIR / "alembic.ini"))
    cfg.attributes["connection"] = connection
    command.upgrade(cfg, revision)


@pytest.fixture
async def migration_engine():
    """A database of its own, created empty — the shared test DB is already at
    head, so it cannot exercise an upgrade path."""
    base_url, db_name = TEST_DATABASE_URL.rsplit("/", 1)
    db_name = f"{db_name}_migration"
    admin = create_async_engine(f"{base_url}/postgres", isolation_level="AUTOCOMMIT")
    async with admin.connect() as conn:
        await conn.execute(text(f'DROP DATABASE IF EXISTS "{db_name}"'))
        await conn.execute(text(f'CREATE DATABASE "{db_name}"'))
    await admin.dispose()
    engine = create_async_engine(f"{base_url}/{db_name}")
    yield engine
    await engine.dispose()


async def test_pins_become_features_keeping_ids_and_coordinates(migration_engine):
    user_id, world_id, map_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    entity_pin_id, free_pin_id = uuid.uuid4(), uuid.uuid4()

    async with migration_engine.begin() as conn:
        await conn.run_sync(_upgrade_to, PRE_2_0_HEAD)
        await conn.execute(
            text(
                "INSERT INTO users (id, email, display_name, is_admin)"
                " VALUES (:i, 'mig@example.com', 'Mig', false)"
            ),
            {"i": user_id},
        )
        await conn.execute(
            text(
                "INSERT INTO worlds (id, name, slug, description, owner_id)"
                " VALUES (:i, 'Aria', 'aria', '', :o)"
            ),
            {"i": world_id, "o": user_id},
        )
        await conn.execute(
            text(
                "INSERT INTO maps (id, world_id, uploader_id, name, sort_order, filename,"
                " content_type, size_bytes, width, height, object_key)"
                " VALUES (:i, :w, :u, 'Coast', 0, 'coast.png', 'image/png', 10, 800, 600, 'k/1')"
            ),
            {"i": map_id, "w": world_id, "u": user_id},
        )
        await conn.execute(
            text(
                "INSERT INTO map_pins (id, map_id, label, x, y, hidden_from_public)"
                " VALUES (:i, :m, 'Dragon lair', 0.25, 0.75, false),"
                "        (:j, :m, 'Secret vault', 0.5, 0.5, true)"
            ),
            {"i": entity_pin_id, "j": free_pin_id, "m": map_id},
        )

    async with migration_engine.begin() as conn:
        await conn.run_sync(_upgrade_to, "head")

    async with migration_engine.connect() as conn:
        rows = (
            await conn.execute(
                text(
                    "SELECT id, kind, label, geometry, hidden_from_public"
                    " FROM map_features ORDER BY label"
                )
            )
        ).all()
        # map_pins is gone, not merely emptied.
        exists = (
            await conn.execute(text("SELECT to_regclass('public.map_pins') IS NOT NULL"))
        ).scalar_one()

    assert exists is False
    assert [r.id for r in rows] == [entity_pin_id, free_pin_id]
    assert {r.kind for r in rows} == {"pin"}
    assert rows[0].geometry == {"x": 0.25, "y": 0.75}
    assert rows[1].geometry == {"x": 0.5, "y": 0.5}
    assert [r.hidden_from_public for r in rows] == [False, True]
