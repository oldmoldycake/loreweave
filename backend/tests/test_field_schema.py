import uuid

import httpx
import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine


async def _person_type_id(client: httpx.AsyncClient, world: dict) -> str:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    return next(t["id"] for t in types if t["key"] == "person")


async def _field_sql(
    engine: AsyncEngine,
    world_id: str,
    entity_type_id: str,
    *,
    key: str = "age",
    label: str = "Age",
    field_type: str = "number",
    config: str = "'{}'::jsonb",
    required: bool = False,
) -> str:
    field_id = str(uuid.uuid4())
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO field_definitions (id, world_id, entity_type_id, key,"
                f" label, field_type, config, required, sort_order)"
                f" VALUES (:i, :w, :t, :k, :l, :f, {config}, :r, 0)"
            ),
            {
                "i": field_id,
                "w": world_id,
                "t": entity_type_id,
                "k": key,
                "l": label,
                "f": field_type,
                "r": required,
            },
        )
    return field_id


async def test_migration_creates_new_tables(database_engine: AsyncEngine) -> None:
    async with database_engine.connect() as conn:
        tables = await conn.run_sync(lambda c: inspect(c).get_table_names())
    assert {"field_definitions", "entity_mentions"} <= set(tables)


async def test_entities_default_to_empty_custom_fields(client, world) -> None:
    person = await _person_type_id(client, world)
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": person, "name": "Frodo"},
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["custom_fields"] == {}


async def test_unknown_field_definition_rejected(client, world) -> None:
    person = await _person_type_id(client, world)
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={
            "entity_type_id": person,
            "name": "Frodo",
            "custom_fields": {str(uuid.uuid4()): "x"},
        },
    )
    assert resp.status_code == 422


async def test_valid_value_stored_and_returned(client, world, database_engine) -> None:
    person = await _person_type_id(client, world)
    field_id = await _field_sql(database_engine, world["id"], person)
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={
            "entity_type_id": person,
            "name": "Frodo",
            "custom_fields": {field_id: 50},
        },
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["custom_fields"] == {field_id: 50}


async def test_required_enforced_on_create_only(client, world, database_engine) -> None:
    person = await _person_type_id(client, world)
    await _field_sql(
        database_engine,
        world["id"],
        person,
        key="domain",
        label="Domain",
        field_type="text",
        required=True,
    )
    url = f"/api/worlds/{world['id']}/entities"
    resp = await client.post(url, json={"entity_type_id": person, "name": "Frodo"})
    assert resp.status_code == 422  # missing required on CREATE

    age = await _field_sql(database_engine, world["id"], person)
    # PATCH validates provided values only: an entity created before the
    # required field existed can still be edited without supplying it.
    async with database_engine.begin() as conn:
        await conn.execute(text("DELETE FROM field_definitions WHERE key = 'domain'"))
    created = (await client.post(url, json={"entity_type_id": person, "name": "Frodo"})).json()
    await _field_sql(
        database_engine,
        world["id"],
        person,
        key="domain2",
        label="Domain",
        field_type="text",
        required=True,
    )
    resp = await client.patch(f"{url}/{created['id']}", json={"custom_fields": {age: 33}})
    assert resp.status_code == 200, resp.text
    assert resp.json()["custom_fields"] == {age: 33}


async def test_patch_merges_per_key_and_null_clears(client, world, database_engine) -> None:
    person = await _person_type_id(client, world)
    age = await _field_sql(database_engine, world["id"], person)
    alive = await _field_sql(
        database_engine,
        world["id"],
        person,
        key="alive",
        label="Alive",
        field_type="boolean",
    )
    url = f"/api/worlds/{world['id']}/entities"
    created = (
        await client.post(
            url,
            json={
                "entity_type_id": person,
                "name": "Frodo",
                "custom_fields": {age: 50, alive: True},
            },
        )
    ).json()
    resp = await client.patch(f"{url}/{created['id']}", json={"custom_fields": {age: 51}})
    assert resp.json()["custom_fields"] == {age: 51, alive: True}  # merged
    resp = await client.patch(f"{url}/{created['id']}", json={"custom_fields": {alive: None}})
    assert resp.json()["custom_fields"] == {age: 51}  # null cleared the key
    # The whole object may not be nulled (non-nullable PATCH rule).
    resp = await client.patch(f"{url}/{created['id']}", json={"custom_fields": None})
    assert resp.status_code == 422


async def test_orphaned_keys_stripped_on_read(client, world, database_engine) -> None:
    person = await _person_type_id(client, world)
    age = await _field_sql(database_engine, world["id"], person)
    created = (
        await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={
                "entity_type_id": person,
                "name": "Frodo",
                "custom_fields": {age: 50},
            },
        )
    ).json()
    async with database_engine.begin() as conn:
        await conn.execute(text("DELETE FROM field_definitions WHERE id = :i"), {"i": age})
    resp = await client.get(f"/api/worlds/{world['id']}/entities/{created['id']}")
    assert resp.json()["custom_fields"] == {}  # stripped, not rewritten
    async with database_engine.connect() as conn:
        raw = (
            await conn.execute(
                text("SELECT custom_fields FROM entities WHERE id = :i"),
                {"i": created["id"]},
            )
        ).scalar_one()
    assert age in raw  # storage untouched


async def test_field_type_check_constraint(client, world, database_engine) -> None:
    person = await _person_type_id(client, world)
    with pytest.raises(IntegrityError):
        await _field_sql(
            database_engine,
            world["id"],
            person,
            key="geo",
            label="Geo",
            field_type="geolocation",
        )


async def test_mention_exactly_one_side_set(client, world, database_engine) -> None:
    person = await _person_type_id(client, world)
    created = (
        await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": "Frodo"},
        )
    ).json()
    with pytest.raises(IntegrityError):
        async with database_engine.begin() as conn:
            await conn.execute(
                text(
                    "INSERT INTO entity_mentions (id, source_entity_id,"
                    " target_entity_id, unresolved_name)"
                    " VALUES (gen_random_uuid(), :s, NULL, NULL)"
                ),
                {"s": created["id"]},
            )
