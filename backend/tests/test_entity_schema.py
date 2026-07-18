import httpx
from sqlalchemy import inspect, text
from sqlalchemy.ext.asyncio import AsyncEngine

ANA = {"email": "ana@example.com", "password": "correct horse battery", "display_name": "Ana"}


async def test_migration_creates_entity_tables(database_engine: AsyncEngine) -> None:
    async with database_engine.connect() as conn:
        tables = await conn.run_sync(lambda c: inspect(c).get_table_names())
    assert {"entity_types", "entities", "tags", "entity_tags"} <= set(tables)


async def test_creating_world_seeds_builtin_types(
    client: httpx.AsyncClient, database_engine: AsyncEngine
) -> None:
    await client.post("/api/auth/register", json=ANA)
    world = (await client.post("/api/worlds", json={"name": "Aria"})).json()

    async with database_engine.connect() as conn:
        keys = (
            (
                await conn.execute(
                    text("SELECT key FROM entity_types WHERE world_id = :w ORDER BY sort_order"),
                    {"w": world["id"]},
                )
            )
            .scalars()
            .all()
        )
    assert keys == [
        "person",
        "place",
        "event",
        "organization",
        "magic_system",
        "item",
        "creature",
        "culture",
    ]


async def test_search_tsv_is_generated_and_queryable(
    client: httpx.AsyncClient, database_engine: AsyncEngine
) -> None:
    await client.post("/api/auth/register", json=ANA)
    world = (await client.post("/api/worlds", json={"name": "Aria"})).json()

    async with database_engine.begin() as conn:
        type_id = (
            await conn.execute(
                text("SELECT id FROM entity_types WHERE world_id = :w AND key = 'person'"),
                {"w": world["id"]},
            )
        ).scalar_one()
        await conn.execute(
            text(
                "INSERT INTO entities (id, world_id, entity_type_id, name, slug, summary,"
                " body, dev_notes, created_at, updated_at) VALUES (gen_random_uuid(), :w,"
                " :t, 'Frodo Baggins', 'frodo-baggins', 'A hobbit of the Shire',"
                " 'Bearer of the One Ring', '', now(), now())"
            ),
            {"w": world["id"], "t": type_id},
        )
        hits = (
            await conn.execute(
                text(
                    "SELECT count(*) FROM entities WHERE world_id = :w"
                    " AND search_tsv @@ websearch_to_tsquery('english', 'hobbit ring')"
                ),
                {"w": world["id"]},
            )
        ).scalar_one()
    assert hits == 1


async def test_world_cascade_delete_succeeds_with_entities(
    client: httpx.AsyncClient, database_engine: AsyncEngine
) -> None:
    await client.post("/api/auth/register", json=ANA)
    world = (await client.post("/api/worlds", json={"name": "Doomed"})).json()
    async with database_engine.begin() as conn:
        type_id = (
            await conn.execute(
                text("SELECT id FROM entity_types WHERE world_id = :w AND key = 'person'"),
                {"w": world["id"]},
            )
        ).scalar_one()
        await conn.execute(
            text(
                "INSERT INTO entities (id, world_id, entity_type_id, name, slug, summary,"
                " body, dev_notes, created_at, updated_at) VALUES (gen_random_uuid(), :w,"
                " :t, 'Doomed Soul', 'doomed-soul', '', '', '', now(), now())"
            ),
            {"w": world["id"], "t": type_id},
        )
        await conn.execute(
            text("DELETE FROM world_members WHERE world_id = :w"), {"w": world["id"]}
        )
        await conn.execute(text("DELETE FROM worlds WHERE id = :w"), {"w": world["id"]})
