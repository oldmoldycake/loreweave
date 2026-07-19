import uuid

import httpx
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.services import calendar_store
from app.services import entities as entities_svc
from app.services import graph as graph_svc
from app.services import public as public_svc
from app.services import timeline as timeline_svc
from app.services.search import search_entities


def _sessionmaker(engine: AsyncEngine):
    return async_sessionmaker(engine, expire_on_commit=False)


async def _entity(client: httpx.AsyncClient, world: dict, name: str, **extra) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == "person")
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name, **extra},
    )
    assert resp.status_code == 201
    return resp.json()


async def _relate(
    client: httpx.AsyncClient,
    world: dict,
    type_key: str,
    source_id: str,
    target_id: str,
    **extra,
) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == type_key)
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": type_id,
            "source_entity_id": source_id,
            "target_entity_id": target_id,
            **extra,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_world_publish_roundtrip(client, world) -> None:
    assert world["published"] is False
    resp = await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    assert resp.status_code == 200
    assert resp.json()["published"] is True


async def test_publish_requires_owner(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    resp = await bob_client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    assert resp.status_code == 403


async def test_world_patch_empty_body_is_editor_allowed(client, world, bob, grant_role) -> None:
    """The owner check applies only to the `published` field — an editor
    who touches nothing else must not be blocked at the route level."""
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    resp = await bob_client.patch(f"/api/worlds/{world['id']}", json={})
    assert resp.status_code == 200
    assert resp.json()["published"] is False


async def test_world_publish_explicit_null_rejected(client, world) -> None:
    resp = await client.patch(f"/api/worlds/{world['id']}", json={"published": None})
    assert resp.status_code == 422


async def test_entity_hide_roundtrip(client, world) -> None:
    e = await _entity(client, world, "Spoiler")
    assert e["hidden_from_public"] is False
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{e['id']}",
        json={"hidden_from_public": True},
    )
    assert resp.status_code == 200
    assert resp.json()["hidden_from_public"] is True


async def test_entity_hidden_from_public_explicit_null_rejected(client, world) -> None:
    e = await _entity(client, world, "Spoiler")
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{e['id']}",
        json={"hidden_from_public": None},
    )
    assert resp.status_code == 422


async def test_batch_hide(client, world) -> None:
    a = await _entity(client, world, "Alpha")
    b = await _entity(client, world, "Beta")
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities/batch",
        json={
            "entity_ids": [a["id"], b["id"]],
            "operation": "set_hidden_from_public",
            "value": True,
        },
    )
    assert resp.status_code == 200
    for eid in (a["id"], b["id"]):
        got = (await client.get(f"/api/worlds/{world['id']}/entities/{eid}")).json()
        assert got["hidden_from_public"] is True


async def test_get_published_world_gates_on_flag(client, world, database_engine) -> None:
    maker = _sessionmaker(database_engine)
    async with maker() as db:
        assert await public_svc.get_published_world(db, world["slug"]) is None
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    async with maker() as db:
        found = await public_svc.get_published_world(db, world["slug"])
        assert found is not None and str(found.id) == world["id"]


async def test_public_only_filters_hidden(client, world, database_engine) -> None:
    visible = await _entity(client, world, "Village")
    hidden = await _entity(client, world, "Secret Lair")
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{hidden['id']}",
        json={"hidden_from_public": True},
    )
    maker = _sessionmaker(database_engine)
    async with maker() as db:
        items, total = await entities_svc.list_entities(
            db,
            uuid.UUID(world["id"]),
            type_key=None,
            tag_names=[],
            limit=50,
            offset=0,
            public_only=True,
        )
        assert [e.name for e, _portrait_id in items] == ["Village"] and total == 1
        assert (
            await entities_svc.get_entity_by_slug(
                db, uuid.UUID(world["id"]), hidden["slug"], public_only=True
            )
            is None
        )
        assert (
            await entities_svc.get_entity_by_slug(
                db, uuid.UUID(world["id"]), visible["slug"], public_only=True
            )
            is not None
        )
        rows = await search_entities(db, uuid.UUID(world["id"]), "secret", public_only=True)
        assert rows == []


async def test_public_overview_excludes_hidden_node_and_its_edges(
    client, world, database_engine
) -> None:
    alpha = await _entity(client, world, "Alpha")
    beta = await _entity(client, world, "Beta")
    hidden = await _entity(client, world, "Hidden Hub")
    await _relate(client, world, "ally-of", alpha["id"], beta["id"])
    await _relate(client, world, "ally-of", alpha["id"], hidden["id"])
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{hidden['id']}",
        json={"hidden_from_public": True},
    )
    maker = _sessionmaker(database_engine)
    async with maker() as db:
        result = await graph_svc.build_overview(
            db, uuid.UUID(world["id"]), limit=40, public_only=True
        )
    names = {n["name"] for n in result["nodes"]}
    assert "Hidden Hub" not in names and {"Alpha", "Beta"} <= names
    assert len(result["edges"]) == 1


async def test_public_overview_degree_and_has_more_ignore_hidden_neighbor(
    client, world, database_engine
) -> None:
    """Alpha's PRIVATE degree is 2 (Beta + Hidden Hub) and its only
    unexpanded tie in public mode leads to the hidden entity. Neither the
    degree count nor `has_more` may hint that the hidden neighbor exists."""
    alpha = await _entity(client, world, "Alpha")
    beta = await _entity(client, world, "Beta")
    hidden = await _entity(client, world, "Hidden Hub")
    await _relate(client, world, "ally-of", alpha["id"], beta["id"])
    await _relate(client, world, "ally-of", alpha["id"], hidden["id"])
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{hidden['id']}",
        json={"hidden_from_public": True},
    )
    maker = _sessionmaker(database_engine)
    async with maker() as db:
        private = await graph_svc.build_overview(db, uuid.UUID(world["id"]), limit=40)
        public = await graph_svc.build_overview(
            db, uuid.UUID(world["id"]), limit=40, public_only=True
        )
    private_alpha = next(n for n in private["nodes"] if n["name"] == "Alpha")
    assert private_alpha["degree"] == 2  # sanity: private mode is unaffected
    public_alpha = next(n for n in public["nodes"] if n["name"] == "Alpha")
    assert public_alpha["degree"] == 1
    assert public_alpha["has_more"] is False


async def test_public_build_graph_hidden_root_is_empty(client, world, database_engine) -> None:
    hidden = await _entity(client, world, "Hidden Root")
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{hidden['id']}",
        json={"hidden_from_public": True},
    )
    maker = _sessionmaker(database_engine)
    async with maker() as db:
        result = await graph_svc.build_graph(
            db,
            uuid.UUID(world["id"]),
            uuid.UUID(hidden["id"]),
            depth=1,
            type_keys=[],
            public_only=True,
        )
    assert result["nodes"] == []
    assert result["edges"] == []
    assert result["truncated"] is False


async def test_public_dated_entities_excludes_hidden(
    client, world, database_engine, active_eras
) -> None:
    eras = await active_eras(world["id"])
    visible = await _entity(client, world, "Visible Event", start_era_id=eras["CE"], start_year=100)
    hidden = await _entity(client, world, "Hidden Event", start_era_id=eras["CE"], start_year=200)
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{hidden['id']}",
        json={"hidden_from_public": True},
    )
    maker = _sessionmaker(database_engine)
    async with maker() as db:
        cal = await calendar_store.get_active_calendar_def(db, uuid.UUID(world["id"]))
        items, truncated = await timeline_svc.dated_entities(
            db, uuid.UUID(world["id"]), [], cal, public_only=True
        )
    assert [e.name for e in items] == [visible["name"]]
    assert truncated is False


async def test_public_dated_relationships_excludes_hidden_endpoint(
    client, world, database_engine, active_eras
) -> None:
    eras = await active_eras(world["id"])
    alpha = await _entity(client, world, "Alpha")
    beta = await _entity(client, world, "Beta")
    hidden = await _entity(client, world, "Hidden Hub")
    await _relate(
        client,
        world,
        "ally-of",
        alpha["id"],
        beta["id"],
        start_era_id=eras["CE"],
        start_year=100,
    )
    await _relate(
        client,
        world,
        "ally-of",
        alpha["id"],
        hidden["id"],
        start_era_id=eras["CE"],
        start_year=200,
    )
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{hidden['id']}",
        json={"hidden_from_public": True},
    )
    maker = _sessionmaker(database_engine)
    async with maker() as db:
        cal = await calendar_store.get_active_calendar_def(db, uuid.UUID(world["id"]))
        pairs, truncated = await timeline_svc.dated_relationships(
            db, uuid.UUID(world["id"]), cal, public_only=True
        )
    assert len(pairs) == 1
    rel, _rtype = pairs[0]
    assert {rel.source_entity_id, rel.target_entity_id} == {
        uuid.UUID(alpha["id"]),
        uuid.UUID(beta["id"]),
    }
    assert truncated is False
