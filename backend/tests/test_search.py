import uuid as uuidlib

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from tests.conftest import TEST_DATABASE_URL

ANA_USER = {
    "email": "ana@example.com",
    "password": "correct horse battery",
    "display_name": "Ana",
}


# TODO(merge): move to conftest (Task 2 adds the shared version)
@pytest.fixture
async def world(client):
    resp = await client.post("/api/auth/register", json=ANA_USER)
    assert resp.status_code == 201
    resp = await client.post("/api/worlds", json={"name": "Aria"})
    assert resp.status_code == 201
    return resp.json()


# TODO(merge): replace with the API-based helper once Task 2 lands
async def _entity(client: httpx.AsyncClient, world: dict, name: str, **extra) -> dict:
    engine = create_async_engine(TEST_DATABASE_URL)
    eid = str(uuidlib.uuid4())
    async with engine.begin() as conn:
        type_id = (
            await conn.execute(
                text("SELECT id FROM entity_types WHERE world_id = :w AND key = 'person'"),
                {"w": world["id"]},
            )
        ).scalar_one()
        await conn.execute(
            text(
                "INSERT INTO entities (id, world_id, entity_type_id, name, slug, summary,"
                " body, dev_notes, created_at, updated_at) VALUES (:id, :w, :t, :n,"
                " :slug, :summary, :body, '', now(), now())"
            ),
            {
                "id": eid,
                "w": world["id"],
                "t": type_id,
                "n": name,
                "slug": name.lower().replace(" ", "-") + "-" + eid[:8],
                "summary": extra.get("summary", ""),
                "body": extra.get("body", ""),
            },
        )
    await engine.dispose()
    return {"id": eid, "name": name}


async def test_search_ranks_name_matches_first(client, world) -> None:
    await _entity(client, world, "Smaug the Dragon")
    await _entity(client, world, "Bilbo", body="He once faced a dragon under the mountain.")

    results = (await client.get(f"/api/worlds/{world['id']}/search?q=dragon")).json()
    assert [r["name"] for r in results] == ["Smaug the Dragon", "Bilbo"]
    assert results[0]["rank"] > results[1]["rank"]


async def test_search_snippet_highlights_matches(client, world) -> None:
    await _entity(client, world, "Bilbo", body="He once faced a dragon under the mountain.")
    results = (await client.get(f"/api/worlds/{world['id']}/search?q=dragon")).json()
    assert "«dragon»" in results[0]["snippet"]


async def test_search_is_world_scoped(client, world) -> None:
    await _entity(client, world, "Smaug the Dragon")
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    results = (await client.get(f"/api/worlds/{other['id']}/search?q=dragon")).json()
    assert results == []


async def test_search_rejects_short_query(client, world) -> None:
    resp = await client.get(f"/api/worlds/{world['id']}/search?q=a")
    assert resp.status_code == 422
