import uuid

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.test_graph import _entity

BUILTIN_COUNT = 8  # person … culture, seeded by v0.2


async def _types(client: httpx.AsyncClient, world: dict) -> list[dict]:
    resp = await client.get(f"/api/worlds/{world['id']}/entities/types")
    assert resp.status_code == 200
    return resp.json()


async def _create(client: httpx.AsyncClient, world: dict, **body) -> httpx.Response:
    return await client.post(f"/api/worlds/{world['id']}/entities/types", json=body)


async def test_types_say_how_many_entities_they_have(client, world) -> None:
    await _entity(client, world, "place", "The Shire")
    types = await _types(client, world)
    assert {t["key"]: t["entity_count"] for t in types if t["entity_count"]} == {"place": 1}
    assert len(types) == BUILTIN_COUNT  # types without entities are still listed


async def test_create_custom_type(client, world) -> None:
    resp = await _create(client, world, name="Deity", icon="crown", color="#facc15")
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["key"] == "deity"
    assert body["is_builtin"] is False
    assert body["sort_order"] == BUILTIN_COUNT  # appended after the builtins
    assert [t["key"] for t in await _types(client, world)][-1] == "deity"


async def test_create_defaults_and_key_suffixing(client, world) -> None:
    first = await _create(client, world, name="Deity")
    assert first.json()["icon"] == "box"
    assert first.json()["color"] == "#6366f1"
    second = await _create(client, world, name="Deity!")
    assert second.json()["key"] == "deity-2"


async def test_invalid_color_rejected(client, world) -> None:
    resp = await _create(client, world, name="Deity", color="gold")
    assert resp.status_code == 422


async def test_patch_builtin_labels_but_not_key(client, world) -> None:
    person = next(t for t in await _types(client, world) if t["key"] == "person")
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/types/{person['id']}",
        json={"name": "Character", "color": "#0ea5e9"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["name"] == "Character"
    assert resp.json()["key"] == "person"  # immutable
    assert (
        await client.patch(
            f"/api/worlds/{world['id']}/entities/types/{person['id']}",
            json={"name": None},
        )
    ).status_code == 422


async def test_delete_builtin_409(client, world) -> None:
    person = next(t for t in await _types(client, world) if t["key"] == "person")
    resp = await client.delete(f"/api/worlds/{world['id']}/entities/types/{person['id']}")
    assert resp.status_code == 409


async def test_delete_custom_with_entities_409(client, world) -> None:
    deity = (await _create(client, world, name="Deity")).json()
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": deity["id"], "name": "Elbereth"},
    )
    assert resp.status_code == 201
    url = f"/api/worlds/{world['id']}/entities/types/{deity['id']}"
    resp = await client.delete(url)
    assert resp.status_code == 409
    assert resp.json()["detail"] == "1 entity still uses this type"
    await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": deity["id"], "name": "Varda"},
    )
    assert (await client.delete(url)).json()["detail"] == "2 entities still use this type"


async def test_delete_empty_custom_cascades_field_definitions(
    client, world, database_engine: AsyncEngine
) -> None:
    deity = (await _create(client, world, name="Deity")).json()
    # Fields API is a sibling task — seed a definition via SQL.
    field_id = str(uuid.uuid4())
    async with database_engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO field_definitions (id, world_id, entity_type_id,"
                " key, label, field_type, config, required, sort_order)"
                " VALUES (:i, :w, :t, 'domain', 'Domain', 'text', '{}'::jsonb,"
                " false, 0)"
            ),
            {"i": field_id, "w": world["id"], "t": deity["id"]},
        )
    resp = await client.delete(f"/api/worlds/{world['id']}/entities/types/{deity['id']}")
    assert resp.status_code == 204
    async with database_engine.connect() as conn:
        remaining = (
            await conn.execute(
                text("SELECT count(*) FROM field_definitions WHERE id = :i"),
                {"i": field_id},
            )
        ).scalar_one()
    assert remaining == 0


async def test_delete_race_returns_409(client, world, monkeypatch) -> None:
    """TOCTOU net: a row inserted between the in-use count and the delete's
    commit must surface as 409, not a raw FK-violation 500. The race window
    itself isn't reachable from a single test client, so the in-use count
    is faked to 0 while a real entity of this type exists — the delete then
    proceeds and the commit hits the FK violation for real."""
    deity = (await _create(client, world, name="Deity")).json()
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": deity["id"], "name": "Elbereth"},
    )
    assert resp.status_code == 201, resp.text

    from sqlalchemy.ext.asyncio import AsyncSession

    original_scalar = AsyncSession.scalar

    async def _fake_scalar(self, statement, *args, **kwargs):
        if "count(" in str(statement).lower():
            return 0
        return await original_scalar(self, statement, *args, **kwargs)

    monkeypatch.setattr(AsyncSession, "scalar", _fake_scalar)

    resp = await client.delete(f"/api/worlds/{world['id']}/entities/types/{deity['id']}")
    assert resp.status_code == 409


async def test_type_isolated_between_worlds(client, world) -> None:
    deity = (await _create(client, world, name="Deity")).json()
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    resp = await client.patch(
        f"/api/worlds/{other['id']}/entities/types/{deity['id']}",
        json={"name": "Stolen"},
    )
    assert resp.status_code == 404


BUILTIN_ICON_NAMES = {
    "person": "user",
    "place": "map-pin",
    "event": "calendar",
    "organization": "building-monument",
    "magic_system": "sparkles",
    "item": "diamond",
    "creature": "paw",
    "culture": "book",
}

# The four Lucide-only names that render as nothing in Tabler (see
# fix(api): valid Tabler icon names for builtin entity types).
STALE_ICON_NAMES = {"landmark", "gem", "paw-print", "scroll"}


async def test_builtin_type_icons_are_valid_tabler_names(client, world) -> None:
    types = await _types(client, world)
    icons_by_key = {t["key"]: t["icon"] for t in types if t["is_builtin"]}
    assert icons_by_key == BUILTIN_ICON_NAMES
    assert not (set(icons_by_key.values()) & STALE_ICON_NAMES)


async def test_non_member_gets_404(client, world) -> None:
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/register",
        json={
            "email": "ben@example.com",
            "password": "another fine passphrase",
            "display_name": "Ben",
        },
    )
    resp = await client.get(f"/api/worlds/{world['id']}/entities/types")
    assert resp.status_code == 404
