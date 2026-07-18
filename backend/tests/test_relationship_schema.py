import httpx
import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine

EXPECTED_KEYS = [
    "parent-of",
    "member-of",
    "located-in",
    "born-in",
    "owns",
    "rules",
    "sibling-of",
    "married-to",
    "ally-of",
    "enemy-of",
]


async def test_migration_creates_relationship_tables(database_engine: AsyncEngine) -> None:
    async with database_engine.connect() as conn:
        tables = await conn.run_sync(lambda c: inspect(c).get_table_names())
    assert {"relationship_types", "relationships", "relationship_tags"} <= set(tables)


async def test_creating_world_seeds_builtin_relationship_types(
    client: httpx.AsyncClient, world: dict, database_engine: AsyncEngine
) -> None:
    async with database_engine.connect() as conn:
        rows = (
            await conn.execute(
                text(
                    "SELECT key, is_directional, is_symmetric FROM relationship_types"
                    " WHERE world_id = :w ORDER BY sort_order"
                ),
                {"w": world["id"]},
            )
        ).all()
    assert [r.key for r in rows] == EXPECTED_KEYS
    assert all(r.is_directional != r.is_symmetric for r in rows)


async def test_type_flags_cannot_agree(world: dict, database_engine: AsyncEngine) -> None:
    with pytest.raises(IntegrityError):
        async with database_engine.begin() as conn:
            await conn.execute(
                text(
                    "INSERT INTO relationship_types (id, world_id, key, forward_label,"
                    " inverse_label, is_directional, is_symmetric, is_builtin, sort_order)"
                    " VALUES (gen_random_uuid(), :w, 'broken', 'broken', 'broken',"
                    " true, true, false, 99)"
                ),
                {"w": world["id"]},
            )


async def test_exact_duplicate_relationship_rejected(
    client: httpx.AsyncClient, world: dict, database_engine: AsyncEngine
) -> None:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    ids = []
    for name in ("Frodo", "Sam"):
        resp = await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": name},
        )
        ids.append(resp.json()["id"])

    insert = text(
        "INSERT INTO relationships (id, world_id, relationship_type_id,"
        " source_entity_id, target_entity_id, note, created_at, updated_at)"
        " SELECT gen_random_uuid(), :w, rt.id, :s, :t, '', now(), now()"
        " FROM relationship_types rt WHERE rt.world_id = :w AND rt.key = 'ally-of'"
    )
    params = {"w": world["id"], "s": ids[0], "t": ids[1]}
    async with database_engine.begin() as conn:
        await conn.execute(insert, params)
    with pytest.raises(IntegrityError):
        async with database_engine.begin() as conn:
            await conn.execute(insert, params)
