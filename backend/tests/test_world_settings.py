"""Renaming, describing and deleting a world."""

import pytest
from botocore.exceptions import ClientError
from sqlalchemy import text

from app.services import storage
from tests.test_maps import _png


async def test_rename_keeps_the_public_link(client, world):
    url = f"/api/worlds/{world['id']}"
    resp = await client.patch(url, json={"name": "Beleriand", "description": "Sunken now."})
    assert resp.status_code == 200
    body = (await client.get(url)).json()
    assert (body["name"], body["description"]) == ("Beleriand", "Sunken now.")
    assert body["slug"] == world["slug"]
    # One field at a time leaves the others alone, and text can be emptied.
    assert (await client.patch(url, json={"description": ""})).json()["name"] == "Beleriand"


@pytest.mark.parametrize("body", [{"name": ""}, {"name": None}, {"description": None}])
async def test_a_world_keeps_a_name(client, world, body):
    assert (await client.patch(f"/api/worlds/{world['id']}", json=body)).status_code == 422


async def test_a_world_starts_as_ember_and_keeps_the_mood_it_gets(client, world):
    url = f"/api/worlds/{world['id']}"
    assert (await client.get(url)).json()["mood"] == "ember"
    assert (await client.patch(url, json={"mood": "sea"})).json()["mood"] == "sea"
    assert (await client.patch(url, json={"name": "Beleriand"})).json()["mood"] == "sea"


@pytest.mark.parametrize("mood", ["volcano", "", None])
async def test_only_known_moods(client, world, mood):
    resp = await client.patch(f"/api/worlds/{world['id']}", json={"mood": mood})
    assert resp.status_code == 422


@pytest.mark.parametrize(
    ("role", "edit", "delete"), [("viewer", 403, 403), ("editor", 200, 403), (None, 404, 404)]
)
async def test_who_may_edit_and_delete(client, world, bob, grant_role, role, edit, delete):
    bob_client, bob_user = bob
    if role:
        await grant_role(world["id"], bob_user["id"], role)
    url = f"/api/worlds/{world['id']}"
    assert (await bob_client.patch(url, json={"name": "Bobland"})).status_code == edit
    assert (await bob_client.delete(url)).status_code == delete
    assert (await client.get(url)).status_code == 200


async def test_delete_world_takes_everything_with_it(client, world, database_engine):
    base = f"/api/worlds/{world['id']}"
    other = (await client.post("/api/worlds", json={"name": "Other"})).json()
    files = {"file": ("a.png", _png(), "image/png")}
    kept = await client.post(f"/api/worlds/{other['id']}/cover", files=files)
    assert kept.status_code == 200

    types = (await client.get(f"{base}/entities/types")).json()
    a, b = [
        (
            await client.post(
                f"{base}/entities",
                json={"entity_type_id": types[0]["id"], "name": name, "tags": ["ring"]},
            )
        ).json()["id"]
        for name in ("Frodo", "Sam")
    ]
    rel_type = (await client.get(f"{base}/relationships/types")).json()[0]["id"]
    made = [
        await client.post(
            f"{base}/relationships",
            json={
                "relationship_type_id": rel_type,
                "source_entity_id": a,
                "target_entity_id": b,
            },
        ),
        await client.post(f"{base}/entities/{a}/media", files=files),
        await client.post(f"{base}/maps", files=files, data={"name": "Coast"}),
        await client.post(f"{base}/cover", files=files),
        await client.post(
            f"{base}/invitations", json={"email": "eve@example.com", "role": "viewer"}
        ),
    ]
    assert [r.status_code for r in made] == [201, 201, 201, 200, 201], [r.text for r in made]
    async with database_engine.connect() as conn:
        keys = (
            await conn.scalars(
                text(
                    "SELECT object_key FROM media UNION ALL SELECT object_key FROM maps"
                    " UNION ALL SELECT cover_object_key FROM worlds WHERE id = :w"
                ),
                {"w": world["id"]},
            )
        ).all()
        tables = (
            await conn.scalars(
                text(
                    "SELECT table_name FROM information_schema.columns"
                    " WHERE column_name = 'world_id' AND table_schema = 'public'"
                )
            )
        ).all()
    assert len(keys) == 3 and {"entities", "maps", "media", "relationships"} <= set(tables)

    assert (await client.delete(base)).status_code == 204
    assert (await client.get(base)).status_code == 404
    assert [w["id"] for w in (await client.get("/api/worlds")).json()] == [other["id"]]
    async with database_engine.connect() as conn:
        for table in tables:
            left = await conn.scalar(
                text(f"SELECT count(*) FROM {table} WHERE world_id = :w"), {"w": world["id"]}
            )
            assert left == 0, table
    for key in keys:
        with pytest.raises(ClientError):
            await storage.get_object_bytes(key)
    assert (await client.get(f"/api/worlds/{other['id']}/cover")).status_code == 200


async def test_delete_world_survives_storage_being_down(client, world, monkeypatch):
    files = {"file": ("a.png", _png(), "image/png")}
    await client.post(f"/api/worlds/{world['id']}/cover", files=files)

    async def _down(key):
        raise ConnectionError

    monkeypatch.setattr(storage, "delete_object", _down)
    assert (await client.delete(f"/api/worlds/{world['id']}")).status_code == 204
    assert (await client.get("/api/worlds")).json() == []
