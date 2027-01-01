"""The migration that gives entities visitors can't see a slug that fits their
name, exercised on a throwaway database."""

import asyncio
import uuid

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from tests.conftest import upgrade_to

BEFORE = "a3f7c2d91b64"


async def _make_world(conn: AsyncConnection, slug: str, *, published: bool) -> dict:
    """Needs the one user. Returns what an entity of the world takes."""
    world = {"w": uuid.uuid4(), "t": uuid.uuid4()}
    await conn.execute(
        text(
            "INSERT INTO worlds (id, name, slug, description, owner_id, published)"
            " SELECT :w, :slug, :slug, '', id, :published FROM users"
        ),
        {"w": world["w"], "slug": slug, "published": published},
    )
    await conn.execute(
        text(
            "INSERT INTO entity_types"
            " (id, world_id, key, name, icon, color, is_builtin, sort_order)"
            " VALUES (:t, :w, 'person', 'Person', 'user', '#112233', true, 0)"
        ),
        world,
    )
    return world


async def _make_entity(
    conn: AsyncConnection, world: dict, name: str, slug: str, *, hidden: bool, minute: int = 0
) -> uuid.UUID:
    entity_id = uuid.uuid4()
    await conn.execute(
        text(
            "INSERT INTO entities (id, world_id, entity_type_id, name, slug, summary, body,"
            " dev_notes, hidden_from_public, created_at, updated_at)"
            " VALUES (:i, :w, :t, :name, :slug, '', '', '', :hidden,"
            " timestamptz '2026-01-01 00:00Z' + :minute * interval '1 minute',"
            " timestamptz '2026-02-01 00:00Z')"
        ),
        {**world, "i": entity_id, "name": name, "slug": slug, "hidden": hidden, "minute": minute},
    )
    return entity_id


@pytest.fixture
async def before(migration_engine):
    """The engine, with the tables as they were and one user."""
    async with migration_engine.begin() as conn:
        await conn.run_sync(upgrade_to, BEFORE)
        await conn.execute(
            text(
                "INSERT INTO users (id, email, display_name, is_admin)"
                " VALUES (gen_random_uuid(), 'mig@example.com', 'Mig', false)"
            )
        )
    return migration_engine


async def _slugs(engine, world: dict) -> dict[str, list[str]]:
    """By name, in the order they were made."""
    found = {}
    async with engine.connect() as conn:
        rows = await conn.execute(
            text("SELECT name, slug FROM entities WHERE world_id = :w ORDER BY created_at"), world
        )
        for name, slug in rows:
            found.setdefault(name, []).append(slug)
    return found


async def test_slugs_follow_the_names_nobody_outside_can_see(before):
    async with before.begin() as conn:
        published = await _make_world(conn, "aria", published=True)
        private = await _make_world(conn, "boreas", published=False)
        for minute, (name, slug, hidden) in enumerate(
            [
                ("Lord Vane", "zzz-king", True),
                ("Seen Anew", "seen-before", False),  # links to it are out there
                ("Mira", "mira-7", True),  # made when there were more of them
                ("Twin", "first", True),
                ("Twin", "second", True),
                ("\u03a9\u03bc\u03ad\u03b3\u03b1", "omega", True),
                # Two that swapped names, and one whose slug a visible one has.
                ("Ash", "birch", True),
                ("Birch", "ash", True),
                ("Seen before", "other", True),
            ]
        ):
            await _make_entity(conn, published, name, slug, hidden=hidden, minute=minute)
        for minute, (name, slug) in enumerate([("Lord Vane", "lord-vane-traitor"), ("Ash", "ash")]):
            await _make_entity(conn, private, name, slug, hidden=False, minute=minute)

    async with before.begin() as conn:
        await conn.run_sync(upgrade_to, "head")

    assert await _slugs(before, published) == {
        "Lord Vane": ["lord-vane"],
        "Seen Anew": ["seen-before"],
        "Mira": ["mira-7"],
        "Twin": ["twin", "twin-2"],
        "\u03a9\u03bc\u03ad\u03b3\u03b1": ["entity"],
        "Ash": ["ash-2"],
        "Birch": ["birch-2"],
        "Seen before": ["seen-before-2"],
    }
    assert await _slugs(before, private) == {"Lord Vane": ["lord-vane"], "Ash": ["ash"]}
    async with before.connect() as conn:
        edited = text("SELECT count(*) FROM entities WHERE updated_at != '2026-02-01 00:00Z'")
        assert await conn.scalar(edited) == 0
        assert await conn.scalar(text("SELECT count(*) FROM entity_versions")) == 0


async def test_a_save_at_the_same_time(before):
    """It has locked the entity before the migration starts, and changes it
    after that."""
    waiting = text(
        "SELECT count(*) FROM pg_locks JOIN pg_database d ON d.oid = database"
        " WHERE NOT granted AND datname = current_database()"
    )
    async with before.begin() as conn:
        world = await _make_world(conn, "aria", published=False)
        entity = {"i": await _make_entity(conn, world, "Mira", "old", hidden=False)}

    async def upgrade() -> None:
        async with before.begin() as conn:
            await conn.run_sync(upgrade_to, "head")

    async with before.connect() as watcher, before.begin() as saving:
        await saving.execute(
            text("SELECT id FROM entities WHERE id = :i FOR NO KEY UPDATE"), entity
        )
        upgrading = asyncio.create_task(upgrade())
        async with asyncio.timeout(10):
            while not await watcher.scalar(waiting):
                assert not upgrading.done(), await upgrading
                await asyncio.sleep(0.01)
        await saving.execute(text("UPDATE entities SET name = 'Vane' WHERE id = :i"), entity)
    await upgrading
    assert await _slugs(before, world) == {"Vane": ["vane"]}
