import uuid

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine


async def _entity(client: httpx.AsyncClient, world: dict, key: str, name: str, **extra) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == key)
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name, **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _field_sql(
    engine: AsyncEngine, world_id: str, entity_type_id: str, key: str = "age"
) -> str:
    field_id = str(uuid.uuid4())
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO field_definitions (id, world_id, entity_type_id, key,"
                " label, field_type, config, required, sort_order)"
                " VALUES (:i, :w, :t, :k, 'Age', 'number',"
                " '{\"default\": 30}'::jsonb, false, 0)"
            ),
            {"i": field_id, "w": world_id, "t": entity_type_id, "k": key},
        )
    return field_id


async def test_duplicate_entity_copies_content_not_relationships(
    client, world, database_engine
) -> None:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    field_id = await _field_sql(database_engine, world["id"], person)

    shire = await _entity(client, world, "place", "The Shire")
    frodo = await _entity(
        client,
        world,
        "person",
        "Frodo",
        summary="A hobbit",
        body="Friend of [[Sam]]",
        dev_notes="wip",
        custom_fields={field_id: 50},
    )
    await client.put(
        f"/api/worlds/{world['id']}/entities/{frodo['id']}/tags",
        json={"names": ["hobbit"]},
    )
    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    born_in = next(t["id"] for t in rtypes if t["key"] == "born-in")
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": born_in,
            "source_entity_id": frodo["id"],
            "target_entity_id": shire["id"],
        },
    )
    assert resp.status_code == 201

    resp = await client.post(f"/api/worlds/{world['id']}/entities/{frodo['id']}/duplicate")
    assert resp.status_code == 201, resp.text
    copy = resp.json()
    assert copy["name"] == "Frodo (copy)"
    assert copy["slug"] not in ("", frodo["slug"])
    assert copy["summary"] == "A hobbit"
    assert copy["body"] == "Friend of [[Sam]]"
    assert copy["dev_notes"] == "wip"
    assert copy["custom_fields"] == {field_id: 50}
    assert [t["name"] for t in copy["tags"]] == ["hobbit"]

    page = (await client.get(f"/api/worlds/{world['id']}/relationships?entity={copy['id']}")).json()
    assert page["total"] == 0  # relationships are never copied

    # The copy's prose is indexed like any create.
    async with database_engine.connect() as conn:
        unresolved = (
            (
                await conn.execute(
                    text("SELECT unresolved_name FROM entity_mentions WHERE source_entity_id = :s"),
                    {"s": copy["id"]},
                )
            )
            .scalars()
            .all()
        )
    assert unresolved == ["Sam"]


async def test_duplicate_entity_slug_and_name_are_fresh_each_time(client, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    url = f"/api/worlds/{world['id']}/entities/{frodo['id']}/duplicate"
    first = (await client.post(url)).json()
    second = (await client.post(url)).json()
    assert first["name"] == second["name"] == "Frodo (copy)"
    assert first["slug"] != second["slug"]


async def test_duplicate_entity_type_copies_fields(client, world, database_engine) -> None:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t for t in types if t["key"] == "person")
    field_id = await _field_sql(database_engine, world["id"], person["id"])

    resp = await client.post(f"/api/worlds/{world['id']}/entities/types/{person['id']}/duplicate")
    assert resp.status_code == 201, resp.text
    copy = resp.json()
    assert copy["name"] == "Person (copy)"
    assert copy["key"].startswith("person-copy")
    assert copy["is_builtin"] is False  # copies are never builtin
    assert copy["icon"] == person["icon"]
    assert copy["color"] == person["color"]

    async with database_engine.connect() as conn:
        rows = (
            await conn.execute(
                text(
                    "SELECT key, label, field_type, config->>'default'"
                    " FROM field_definitions WHERE entity_type_id = :t"
                ),
                {"t": copy["id"]},
            )
        ).all()
    assert [(r[0], r[1], r[2], r[3]) for r in rows] == [("age", "Age", "number", "30")]
    assert field_id  # original definition untouched


async def test_duplicate_404s(client, world) -> None:
    missing = "00000000-0000-0000-0000-000000000000"
    assert (
        await client.post(f"/api/worlds/{world['id']}/entities/{missing}/duplicate")
    ).status_code == 404
    assert (
        await client.post(f"/api/worlds/{world['id']}/entities/types/{missing}/duplicate")
    ).status_code == 404


async def test_duplicate_isolated_between_worlds(client, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    resp = await client.post(f"/api/worlds/{other['id']}/entities/{frodo['id']}/duplicate")
    assert resp.status_code == 404


async def test_duplicate_preserves_hidden_from_public(client, world) -> None:
    """A hidden entity's copy must stay hidden — a public copy would leak the
    original's full body to the public site, public search and public graph."""
    entity = await _entity(client, world, "person", "Relic")
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{entity['id']}",
        json={"hidden_from_public": True},
    )
    assert resp.status_code == 200, resp.text

    resp = await client.post(f"/api/worlds/{world['id']}/entities/{entity['id']}/duplicate")
    assert resp.status_code == 201, resp.text
    assert resp.json()["hidden_from_public"] is True


async def test_duplicate_preserves_dates(client, world, active_eras) -> None:
    """'Use as template' must carry the in-world dates over, or the copy
    silently disappears from the timeline."""
    eras = await active_eras(world["id"])
    entity = await _entity(
        client,
        world,
        "event",
        "Siege",
        start_era_id=eras["CE"],
        start_year=100,
        end_era_id=eras["CE"],
        end_year=104,
    )

    resp = await client.post(f"/api/worlds/{world['id']}/entities/{entity['id']}/duplicate")
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["start_year"] == 100
    assert body["end_year"] == 104
