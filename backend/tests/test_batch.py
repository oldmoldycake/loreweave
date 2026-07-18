import uuid

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

MISSING = "00000000-0000-0000-0000-000000000000"


async def _type_id(client: httpx.AsyncClient, world: dict, key: str = "person") -> str:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    return next(t["id"] for t in types if t["key"] == key)


async def _entity(client: httpx.AsyncClient, world: dict, type_id: str, name: str, **extra) -> dict:
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name, **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _batch(client: httpx.AsyncClient, world: dict, **body) -> httpx.Response:
    return await client.post(f"/api/worlds/{world['id']}/entities/batch", json=body)


async def _get(client, world, entity_id: str) -> dict:
    return (await client.get(f"/api/worlds/{world['id']}/entities/{entity_id}")).json()


async def _field_sql(engine: AsyncEngine, world_id: str, entity_type_id: str) -> str:
    field_id = str(uuid.uuid4())
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO field_definitions (id, world_id, entity_type_id, key,"
                " label, field_type, config, required, sort_order)"
                " VALUES (:i, :w, :t, 'age', 'Age', 'number', '{}'::jsonb,"
                " false, 0)"
            ),
            {"i": field_id, "w": world_id, "t": entity_type_id},
        )
    return field_id


async def test_batch_add_tags(client, world) -> None:
    person = await _type_id(client, world)
    frodo = await _entity(client, world, person, "Frodo")
    sam = await _entity(client, world, person, "Sam")
    await client.put(
        f"/api/worlds/{world['id']}/entities/{frodo['id']}/tags",
        json={"names": ["hobbit"]},
    )
    resp = await _batch(
        client,
        world,
        operation="add_tags",
        entity_ids=[frodo["id"], sam["id"], sam["id"]],  # dupes deduped
        tags=["#Fellowship ", "hobbit"],
    )
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"updated": 2, "skipped": 0}
    assert [t["name"] for t in (await _get(client, world, frodo["id"]))["tags"]] == [
        "fellowship",
        "hobbit",
    ]  # normalized, existing kept, no duplicates
    assert [t["name"] for t in (await _get(client, world, sam["id"]))["tags"]] == [
        "fellowship",
        "hobbit",
    ]


async def test_batch_remove_tags(client, world) -> None:
    person = await _type_id(client, world)
    frodo = await _entity(client, world, person, "Frodo")
    await client.put(
        f"/api/worlds/{world['id']}/entities/{frodo['id']}/tags",
        json={"names": ["hobbit", "ring-bearer"]},
    )
    resp = await _batch(
        client,
        world,
        operation="remove_tags",
        entity_ids=[frodo["id"]],
        tags=["#Hobbit"],
    )
    assert resp.status_code == 200
    assert [t["name"] for t in (await _get(client, world, frodo["id"]))["tags"]] == ["ring-bearer"]


async def test_batch_is_all_or_nothing(client, world) -> None:
    person = await _type_id(client, world)
    frodo = await _entity(client, world, person, "Frodo")
    resp = await _batch(
        client,
        world,
        operation="add_tags",
        entity_ids=[frodo["id"], MISSING],
        tags=["hobbit"],
    )
    assert resp.status_code == 404
    assert (await _get(client, world, frodo["id"]))["tags"] == []  # nothing applied


async def test_batch_set_field(client, world, database_engine) -> None:
    person = await _type_id(client, world)
    age = await _field_sql(database_engine, world["id"], person)
    frodo = await _entity(client, world, person, "Frodo")
    sam = await _entity(client, world, person, "Sam", custom_fields={age: 38})
    resp = await _batch(
        client,
        world,
        operation="set_field",
        entity_ids=[frodo["id"], sam["id"]],
        field_definition_id=age,
        value=50,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"updated": 2, "skipped": 0}
    assert (await _get(client, world, frodo["id"]))["custom_fields"] == {age: 50}
    assert (await _get(client, world, sam["id"]))["custom_fields"] == {age: 50}

    # null clears the key on every selected entity.
    resp = await _batch(
        client,
        world,
        operation="set_field",
        entity_ids=[sam["id"]],
        field_definition_id=age,
        value=None,
    )
    assert resp.status_code == 200
    assert (await _get(client, world, sam["id"]))["custom_fields"] == {}


async def test_batch_set_field_invalid_params_422(client, world, database_engine) -> None:
    person = await _type_id(client, world)
    place = await _type_id(client, world, "place")
    age = await _field_sql(database_engine, world["id"], person)
    frodo = await _entity(client, world, person, "Frodo")
    shire = await _entity(client, world, place, "The Shire")

    bad_value = await _batch(
        client,
        world,
        operation="set_field",
        entity_ids=[frodo["id"]],
        field_definition_id=age,
        value="old",
    )
    assert bad_value.status_code == 422

    unknown_def = await _batch(
        client,
        world,
        operation="set_field",
        entity_ids=[frodo["id"]],
        field_definition_id=MISSING,
        value=50,
    )
    assert unknown_def.status_code == 422

    mixed_types = await _batch(
        client,
        world,
        operation="set_field",
        entity_ids=[frodo["id"], shire["id"]],
        field_definition_id=age,
        value=50,
    )
    assert mixed_types.status_code == 422  # Shire isn't of the field's type


async def test_batch_add_relationship_with_skip_report(client, world) -> None:
    person = await _type_id(client, world)
    place = await _type_id(client, world, "place")
    shire = await _entity(client, world, place, "The Shire")
    frodo = await _entity(client, world, person, "Frodo")
    sam = await _entity(client, world, person, "Sam")
    merry = await _entity(client, world, person, "Merry")

    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    born_in = next(t["id"] for t in rtypes if t["key"] == "born-in")

    # Frodo is already linked — the batch must skip, not fail.
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": born_in,
            "source_entity_id": frodo["id"],
            "target_entity_id": shire["id"],
        },
    )
    assert resp.status_code == 201

    resp = await _batch(
        client,
        world,
        operation="add_relationship",
        entity_ids=[frodo["id"], sam["id"], merry["id"], shire["id"]],
        relationship_type_id=born_in,
        target_entity_id=shire["id"],
    )
    assert resp.status_code == 200, resp.text
    # frodo: duplicate; shire: is the target itself → both skipped.
    assert resp.json() == {"updated": 2, "skipped": 2}

    page = (
        await client.get(
            f"/api/worlds/{world['id']}/relationships?entity={shire['id']}&type=born-in"
        )
    ).json()
    assert page["total"] == 3
    assert {r["source"]["name"] for r in page["items"]} == {"Frodo", "Sam", "Merry"}


async def test_batch_add_symmetric_relationship_skips_mirrors(client, world) -> None:
    person = await _type_id(client, world)
    frodo = await _entity(client, world, person, "Frodo")
    sam = await _entity(client, world, person, "Sam")
    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    ally_of = next(t["id"] for t in rtypes if t["key"] == "ally-of")

    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": ally_of,
            "source_entity_id": sam["id"],  # mirror direction
            "target_entity_id": frodo["id"],
        },
    )
    assert resp.status_code == 201
    resp = await _batch(
        client,
        world,
        operation="add_relationship",
        entity_ids=[sam["id"]],
        relationship_type_id=ally_of,
        target_entity_id=frodo["id"],
    )
    assert resp.json() == {"updated": 0, "skipped": 1}  # canonical pair caught it


async def test_batch_add_relationship_bad_refs(client, world) -> None:
    person = await _type_id(client, world)
    frodo = await _entity(client, world, person, "Frodo")
    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    born_in = next(t["id"] for t in rtypes if t["key"] == "born-in")

    resp = await _batch(
        client,
        world,
        operation="add_relationship",
        entity_ids=[frodo["id"]],
        relationship_type_id=MISSING,
        target_entity_id=frodo["id"],
    )
    assert resp.status_code == 422  # unknown type

    resp = await _batch(
        client,
        world,
        operation="add_relationship",
        entity_ids=[frodo["id"]],
        relationship_type_id=born_in,
        target_entity_id=MISSING,
    )
    # 422, not 404: a bad target *reference* is a validation error, same as
    # create_relationship's "Unknown entity" (app/api/relationships.py) —
    # entity_ids failures stay 404 since those are the operation's subjects.
    assert resp.status_code == 422  # target not in world


async def test_batch_validates_operation_shape(client, world) -> None:
    person = await _type_id(client, world)
    frodo = await _entity(client, world, person, "Frodo")
    resp = await _batch(client, world, operation="explode", entity_ids=[frodo["id"]])
    assert resp.status_code == 422
    resp = await _batch(client, world, operation="add_tags", entity_ids=[])
    assert resp.status_code == 422
    resp = await _batch(client, world, operation="add_tags", entity_ids=[frodo["id"]])
    assert resp.status_code == 422  # tags param missing


async def test_batch_non_member_gets_404(client, world) -> None:
    person = await _type_id(client, world)
    frodo = await _entity(client, world, person, "Frodo")
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/register",
        json={
            "email": "ben@example.com",
            "password": "another fine passphrase",
            "display_name": "Ben",
        },
    )
    resp = await _batch(
        client,
        world,
        operation="add_tags",
        entity_ids=[frodo["id"]],
        tags=["x"],
    )
    assert resp.status_code == 404
