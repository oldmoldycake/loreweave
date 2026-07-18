import uuid

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine


async def _entity(client: httpx.AsyncClient, world: dict, key: str, name: str) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == key)
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _rtype_id(database_engine: AsyncEngine, world: dict, key: str) -> str:
    # DEVIATION from brief: the brief's helper calls
    # GET /api/worlds/{id}/relationships/types (Task 2's endpoint, which does
    # not exist in this worktree). We resolve the same builtin-seeded row id
    # with a direct SQL lookup via the database_engine fixture instead.
    async with database_engine.connect() as conn:
        row = (
            await conn.execute(
                text("SELECT id FROM relationship_types WHERE world_id = :world_id AND key = :key"),
                {"world_id": uuid.UUID(world["id"]), "key": key},
            )
        ).first()
    return str(row[0])


async def _link(
    client: httpx.AsyncClient,
    database_engine: AsyncEngine,
    world: dict,
    type_key: str,
    source: dict,
    target: dict,
    **extra,
) -> httpx.Response:
    return await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": await _rtype_id(database_engine, world, type_key),
            "source_entity_id": source["id"],
            "target_entity_id": target["id"],
            **extra,
        },
    )


async def test_create_and_get_relationship(client, database_engine, world, active_eras) -> None:
    ce = (await active_eras(world["id"]))["CE"]
    frodo = await _entity(client, world, "person", "Frodo")
    shire = await _entity(client, world, "place", "The Shire")
    resp = await _link(
        client,
        database_engine,
        world,
        "born-in",
        frodo,
        shire,
        start_era_id=ce,
        start_year=2968,
        note="Bag End, to be exact",
        weight=5,
        tags=["Canon"],
    )
    assert resp.status_code == 201, resp.text
    created = resp.json()
    assert created["source"]["id"] == frodo["id"]
    assert created["target"]["name"] == "The Shire"
    assert created["start_year"] == 2968
    assert created["weight"] == 5
    assert [t["name"] for t in created["tags"]] == ["canon"]  # normalized

    resp = await client.get(f"/api/worlds/{world['id']}/relationships/{created['id']}")
    assert resp.status_code == 200
    assert resp.json()["note"] == "Bag End, to be exact"


async def test_symmetric_mirror_is_one_row(client, database_engine, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    merry = await _entity(client, world, "person", "Merry")
    first = await _link(client, database_engine, world, "sibling-of", frodo, merry)
    assert first.status_code == 201
    mirror = await _link(client, database_engine, world, "sibling-of", merry, frodo)
    assert mirror.status_code == 409

    for entity in (frodo, merry):
        page = (
            await client.get(f"/api/worlds/{world['id']}/relationships?entity={entity['id']}")
        ).json()
        assert page["total"] == 1
        assert page["items"][0]["id"] == first.json()["id"]


async def test_duplicate_directional_relationship_409(client, database_engine, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    shire = await _entity(client, world, "place", "The Shire")
    first = await _link(client, database_engine, world, "born-in", frodo, shire)
    assert first.status_code == 201
    dupe = await _link(client, database_engine, world, "born-in", frodo, shire)
    assert dupe.status_code == 409
    # Same pair, different type: allowed.
    other_type = await _link(client, database_engine, world, "located-in", frodo, shire)
    assert other_type.status_code == 201


async def test_everyone_born_in_place_z(client, database_engine, world) -> None:
    """The sprint DoD query, verbatim."""
    frodo = await _entity(client, world, "person", "Frodo")
    sam = await _entity(client, world, "person", "Sam")
    merry = await _entity(client, world, "person", "Merry")
    shire = await _entity(client, world, "place", "The Shire")
    buckland = await _entity(client, world, "place", "Buckland")
    await _link(client, database_engine, world, "born-in", frodo, shire)
    await _link(client, database_engine, world, "born-in", sam, shire)
    await _link(client, database_engine, world, "born-in", merry, buckland)

    page = (
        await client.get(
            f"/api/worlds/{world['id']}/relationships?entity={shire['id']}&type=born-in"
        )
    ).json()
    assert page["total"] == 2
    assert {r["source"]["name"] for r in page["items"]} == {"Frodo", "Sam"}


async def test_tag_filter_is_and(client, database_engine, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    sam = await _entity(client, world, "person", "Sam")
    shire = await _entity(client, world, "place", "The Shire")
    await _link(client, database_engine, world, "born-in", frodo, shire, tags=["canon", "movie"])
    await _link(client, database_engine, world, "born-in", sam, shire, tags=["canon"])

    page = (await client.get(f"/api/worlds/{world['id']}/relationships?tag=canon&tag=movie")).json()
    assert page["total"] == 1
    assert page["items"][0]["source"]["name"] == "Frodo"


async def test_date_validation(client, database_engine, world, active_eras) -> None:
    ce = (await active_eras(world["id"]))["CE"]
    frodo = await _entity(client, world, "person", "Frodo")
    shire = await _entity(client, world, "place", "The Shire")
    resp = await _link(client, database_engine, world, "born-in", frodo, shire, start_month=13)
    assert resp.status_code == 422
    resp = await _link(
        client,
        database_engine,
        world,
        "born-in",
        frodo,
        shire,
        start_era_id=ce,
        end_era_id=ce,
        start_year=3000,
        end_year=2999,
    )
    assert resp.status_code == 422
    # Partial dates are fine: year-only range.
    resp = await _link(
        client,
        database_engine,
        world,
        "born-in",
        frodo,
        shire,
        start_era_id=ce,
        end_era_id=ce,
        start_year=2968,
        end_year=3021,
    )
    assert resp.status_code == 201


async def test_patch_updates_and_clears(client, database_engine, world, active_eras) -> None:
    ce = (await active_eras(world["id"]))["CE"]
    frodo = await _entity(client, world, "person", "Frodo")
    shire = await _entity(client, world, "place", "The Shire")
    created = (
        await _link(
            client,
            database_engine,
            world,
            "born-in",
            frodo,
            shire,
            start_era_id=ce,
            start_year=2968,
            weight=3,
        )
    ).json()
    url = f"/api/worlds/{world['id']}/relationships/{created['id']}"

    resp = await client.patch(url, json={"note": "updated", "weight": 7})
    assert resp.status_code == 200
    assert resp.json()["note"] == "updated"
    assert resp.json()["weight"] == 7
    assert resp.json()["start_year"] == 2968  # untouched fields survive

    # Nullable fields clear via explicit null…
    resp = await client.patch(url, json={"start_era_id": None, "start_year": None, "weight": None})
    assert resp.status_code == 200
    assert resp.json()["start_year"] is None
    assert resp.json()["weight"] is None

    # …non-nullable fields reject it.
    assert (await client.patch(url, json={"note": None})).status_code == 422
    assert (await client.patch(url, json={"tags": None})).status_code == 422

    # Tags are replaced wholesale when present.
    resp = await client.patch(url, json={"tags": ["canon", "revised"]})
    assert [t["name"] for t in resp.json()["tags"]] == ["canon", "revised"]


async def test_patch_cannot_rewire(client, database_engine, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    sam = await _entity(client, world, "person", "Sam")
    shire = await _entity(client, world, "place", "The Shire")
    created = (await _link(client, database_engine, world, "born-in", frodo, shire)).json()

    resp = await client.patch(
        f"/api/worlds/{world['id']}/relationships/{created['id']}",
        json={"source_entity_id": sam["id"]},  # unknown field: ignored
    )
    assert resp.status_code == 200
    assert resp.json()["source"]["id"] == frodo["id"]


async def test_delete_relationship(client, database_engine, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    shire = await _entity(client, world, "place", "The Shire")
    created = (await _link(client, database_engine, world, "born-in", frodo, shire)).json()
    url = f"/api/worlds/{world['id']}/relationships/{created['id']}"
    assert (await client.delete(url)).status_code == 204
    assert (await client.get(url)).status_code == 404


async def test_relationships_isolated_between_worlds(client, database_engine, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    shire = await _entity(client, world, "place", "The Shire")
    created = (await _link(client, database_engine, world, "born-in", frodo, shire)).json()
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()

    # Real relationship id, wrong world path → 404.
    resp = await client.get(f"/api/worlds/{other['id']}/relationships/{created['id']}")
    assert resp.status_code == 404


async def test_non_member_gets_404(client, database_engine, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    shire = await _entity(client, world, "place", "The Shire")
    created = (await _link(client, database_engine, world, "born-in", frodo, shire)).json()
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/register",
        json={
            "email": "ben@example.com",
            "password": "another fine passphrase",
            "display_name": "Ben",
        },
    )
    resp = await client.get(f"/api/worlds/{world['id']}/relationships/{created['id']}")
    assert resp.status_code == 404


async def test_bad_references_are_422(client, database_engine, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    shire = await _entity(client, world, "place", "The Shire")
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    alien = await _entity(client, other, "person", "Zog")

    # Unknown relationship type id.
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": "00000000-0000-0000-0000-000000000000",
            "source_entity_id": frodo["id"],
            "target_entity_id": shire["id"],
        },
    )
    assert resp.status_code == 422

    # Entity from another world.
    assert (await _link(client, database_engine, world, "born-in", alien, shire)).status_code == 422

    # Self-relation.
    assert (await _link(client, database_engine, world, "ally-of", frodo, frodo)).status_code == 422


async def test_relationship_tag_filter_accepts_any_spelling(client, world) -> None:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    ids = []
    for name in ("Frodo", "Sam"):
        resp = await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": name},
        )
        ids.append(resp.json()["id"])
    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    ally_of = next(t["id"] for t in rtypes if t["key"] == "ally-of")
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": ally_of,
            "source_entity_id": ids[0],
            "target_entity_id": ids[1],
            "tags": ["canon"],
        },
    )
    assert resp.status_code == 201

    resp = await client.get(f"/api/worlds/{world['id']}/relationships", params={"tag": "#Canon "})
    assert resp.status_code == 200
    assert resp.json()["total"] == 1

    resp = await client.get(f"/api/worlds/{world['id']}/relationships", params={"tag": "x" * 101})
    assert resp.status_code == 422
