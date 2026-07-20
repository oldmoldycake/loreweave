import asyncio
import io
import uuid

import httpx
import sqlalchemy as sa
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.services import entities as entities_svc


def _png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), (200, 30, 30)).save(buf, format="PNG")
    return buf.getvalue()


async def _type_id(client: httpx.AsyncClient, world: dict, key: str) -> str:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    return next(t["id"] for t in types if t["key"] == key)


async def _create(client, world, key="person", name="Frodo", **extra) -> dict:
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": await _type_id(client, world, key), "name": name, **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_list_entity_types(client, world) -> None:
    resp = await client.get(f"/api/worlds/{world['id']}/entities/types")
    assert resp.status_code == 200
    types = resp.json()
    assert len(types) == 8
    assert types[0]["key"] == "person"
    assert types[0]["is_builtin"] is True


async def test_create_and_get_entity(client, world) -> None:
    created = await _create(
        client,
        world,
        name="Frodo Baggins",
        summary="A hobbit",
        body="Bearer of the **One Ring**.",
        dev_notes="rework arc",
    )
    assert created["slug"] == "frodo-baggins"

    resp = await client.get(f"/api/worlds/{world['id']}/entities/{created['id']}")
    assert resp.status_code == 200
    body = resp.json()
    assert body["body"] == "Bearer of the **One Ring**."
    assert body["dev_notes"] == "rework arc"
    assert body["tags"] == []


async def test_entity_slugs_unique_per_world(client, world) -> None:
    first = await _create(client, world, name="Frodo")
    second = await _create(client, world, name="Frodo")
    assert first["slug"] == "frodo"
    assert second["slug"] == "frodo-2"


async def test_list_entities_filters_by_type(client, world) -> None:
    await _create(client, world, key="person", name="Frodo")
    await _create(client, world, key="place", name="The Shire")

    page = (await client.get(f"/api/worlds/{world['id']}/entities?type=person")).json()
    assert page["total"] == 1
    assert page["items"][0]["name"] == "Frodo"

    page = (await client.get(f"/api/worlds/{world['id']}/entities")).json()
    assert page["total"] == 2


async def test_patch_updates_entity(client, world) -> None:
    created = await _create(client, world, name="Frodo")
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{created['id']}",
        json={"summary": "Ring-bearer", "dev_notes": "done"},
    )
    assert resp.status_code == 200
    assert resp.json()["summary"] == "Ring-bearer"
    assert resp.json()["name"] == "Frodo"  # untouched fields survive


async def test_delete_entity(client, world) -> None:
    created = await _create(client, world, name="Frodo")
    assert (
        await client.delete(f"/api/worlds/{world['id']}/entities/{created['id']}")
    ).status_code == 204
    assert (
        await client.get(f"/api/worlds/{world['id']}/entities/{created['id']}")
    ).status_code == 404


async def test_entities_isolated_between_worlds(client, world) -> None:
    created = await _create(client, world, name="Frodo")
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()

    # Real entity id, wrong world path → 404.
    resp = await client.get(f"/api/worlds/{other['id']}/entities/{created['id']}")
    assert resp.status_code == 404


async def test_non_member_gets_404(client, world) -> None:
    created = await _create(client, world, name="Frodo")
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/register",
        json={
            "email": "ben@example.com",
            "password": "another fine passphrase",
            "display_name": "Ben",
        },
    )
    resp = await client.get(f"/api/worlds/{world['id']}/entities/{created['id']}")
    assert resp.status_code == 404


async def test_patch_explicit_null_rejected(client, world) -> None:
    created = await _create(client, world, name="Frodo")
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{created['id']}", json={"name": None}
    )
    assert resp.status_code == 422


async def test_patch_empty_body_is_noop(client, world) -> None:
    created = await _create(client, world, name="Frodo")
    resp = await client.patch(f"/api/worlds/{world['id']}/entities/{created['id']}", json={})
    assert resp.status_code == 200
    assert resp.json()["name"] == "Frodo"


async def test_tag_filter_accepts_any_spelling(client, world) -> None:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    created = (
        await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": "Frodo"},
        )
    ).json()
    await client.put(
        f"/api/worlds/{world['id']}/entities/{created['id']}/tags",
        json={"names": ["magic user"]},
    )
    resp = await client.get(f"/api/worlds/{world['id']}/entities", params={"tag": "#Magic User "})
    assert resp.status_code == 200
    assert resp.json()["total"] == 1

    resp = await client.get(f"/api/worlds/{world['id']}/entities", params={"tag": "x" * 101})
    assert resp.status_code == 422


async def test_sort_default_is_name(client, world) -> None:
    await _create(client, world, name="Zelda")
    await _create(client, world, name="Anna")
    page = (await client.get(f"/api/worlds/{world['id']}/entities")).json()
    assert [e["name"] for e in page["items"]] == ["Anna", "Zelda"]


async def test_sort_updated_returns_most_recently_patched_first(client, world) -> None:
    # Alphabetical (default) order is [Aragorn, Bilbo] — patching Bilbo after
    # creation must flip that under sort=updated, proving it's not just
    # coincidentally matching name order.
    await _create(client, world, name="Aragorn")
    bilbo = await _create(client, world, name="Bilbo")
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{bilbo['id']}", json={"summary": "bumped"}
    )
    assert resp.status_code == 200

    page = (await client.get(f"/api/worlds/{world['id']}/entities")).json()
    assert [e["name"] for e in page["items"]] == ["Aragorn", "Bilbo"]  # default: name

    page = (
        await client.get(f"/api/worlds/{world['id']}/entities", params={"sort": "updated"})
    ).json()
    assert [e["name"] for e in page["items"]] == ["Bilbo", "Aragorn"]


async def test_sort_invalid_value_rejected(client, world) -> None:
    resp = await client.get(f"/api/worlds/{world['id']}/entities", params={"sort": "bogus"})
    assert resp.status_code == 422


async def _page_all_ids(client, world, *, sort: str, limit: int) -> list[str]:
    seen: list[str] = []
    offset = 0
    while True:
        page = (
            await client.get(
                f"/api/worlds/{world['id']}/entities",
                params={"sort": sort, "limit": limit, "offset": offset},
            )
        ).json()
        seen.extend(e["id"] for e in page["items"])
        offset += limit
        if offset >= page["total"]:
            break
    return seen


async def test_sort_updated_query_has_id_tie_break(
    client, world, database_engine: AsyncEngine
) -> None:
    """Direct check on the emitted SQL: `Entity.id` must be a secondary
    ORDER BY key. The pagination test below can't reliably RED this alone —
    Postgres tends to return tied rows in the same physical order across
    repeated identical queries against unchanged data, so a missing
    tie-break doesn't reproduce as a flip-flopping result in one test run."""
    await _create(client, world, name="Frodo")

    captured: list[str] = []

    def _capture(conn, cursor, statement, parameters, context, executemany) -> None:
        captured.append(statement)

    sync_engine = database_engine.sync_engine
    sa.event.listen(sync_engine, "before_cursor_execute", _capture)
    try:
        maker = async_sessionmaker(database_engine, expire_on_commit=False)
        async with maker() as db:
            await entities_svc.list_entities(
                db,
                uuid.UUID(world["id"]),
                type_key=None,
                tag_names=[],
                limit=50,
                offset=0,
                sort="updated",
            )
    finally:
        sa.event.remove(sync_engine, "before_cursor_execute", _capture)

    [select_stmt] = [s for s in captured if "ORDER BY entities." in s]
    order_by_clause = select_stmt.split("ORDER BY", 1)[1]
    assert "entities.updated_at DESC" in order_by_clause
    assert "entities.id" in order_by_clause


async def test_sort_updated_pagination_stable_across_tied_updated_at(client, world) -> None:
    # A batch commits once for every selected entity — Postgres's now() is
    # transaction-start time, so all three get an IDENTICAL updated_at.
    # Without a stable secondary key (Entity.id), paging with limit/offset
    # over a tie has unspecified relative order and can duplicate or drop
    # rows across separate page fetches (Task 13's "load more").
    ids = [(await _create(client, world, name=n))["id"] for n in ("Aragorn", "Bilbo", "Celeborn")]
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities/batch",
        json={"operation": "set_hidden_from_public", "entity_ids": ids, "value": True},
    )
    assert resp.status_code == 200, resp.text

    first_pass = await _page_all_ids(client, world, sort="updated", limit=2)
    second_pass = await _page_all_ids(client, world, sort="updated", limit=2)
    assert sorted(first_pass) == sorted(ids)  # full set, no drops
    assert len(first_pass) == len(set(first_pass))  # no duplicates within a pass
    assert first_pass == second_pass  # identical order across repeated pagination runs


async def test_list_entities_expose_portrait_media_id(jobs_recording_client) -> None:
    client, _jobs = jobs_recording_client
    resp = await client.post(
        "/api/auth/register",
        json={
            "email": "ana@example.com",
            "password": "correct horse battery",
            "display_name": "Ana",
        },
    )
    assert resp.status_code == 201
    world = (await client.post("/api/worlds", json={"name": "Aria"})).json()
    entity = await _create(client, world, name="Frodo")
    await _create(client, world, name="Sam")

    upload = await client.post(
        f"/api/worlds/{world['id']}/entities/{entity['id']}/media",
        files={"file": ("portrait.png", _png(), "image/png")},
        data={"media_role": "portrait"},
    )
    assert upload.status_code == 201, upload.text
    media_id = upload.json()["id"]

    page = (await client.get(f"/api/worlds/{world['id']}/entities")).json()
    by_name = {e["name"]: e for e in page["items"]}
    assert by_name["Frodo"]["portrait_media_id"] == media_id
    assert by_name["Sam"]["portrait_media_id"] is None


async def test_get_entity_returns_real_portrait_media_id(jobs_recording_client) -> None:
    """The single-entity GET route (unlike the list route) does its own
    lookup rather than a join — verify it isn't silently defaulting to None
    for an entity that actually has a portrait."""
    client, _jobs = jobs_recording_client
    resp = await client.post(
        "/api/auth/register",
        json={
            "email": "ana@example.com",
            "password": "correct horse battery",
            "display_name": "Ana",
        },
    )
    assert resp.status_code == 201
    world = (await client.post("/api/worlds", json={"name": "Aria"})).json()
    entity = await _create(client, world, name="Frodo")
    assert entity["portrait_media_id"] is None  # freshly created: no media yet

    upload = await client.post(
        f"/api/worlds/{world['id']}/entities/{entity['id']}/media",
        files={"file": ("portrait.png", _png(), "image/png")},
        data={"media_role": "portrait"},
    )
    assert upload.status_code == 201, upload.text
    media_id = upload.json()["id"]

    fetched = (await client.get(f"/api/worlds/{world['id']}/entities/{entity['id']}")).json()
    assert fetched["portrait_media_id"] == media_id


async def test_patch_entity_returns_real_portrait_media_id(jobs_recording_client) -> None:
    """The PATCH route does its own portrait lookup too (like GET) — verify
    updating an unrelated field doesn't silently default portrait_media_id
    back to None for an entity that actually has a portrait."""
    client, _jobs = jobs_recording_client
    resp = await client.post(
        "/api/auth/register",
        json={
            "email": "ana@example.com",
            "password": "correct horse battery",
            "display_name": "Ana",
        },
    )
    assert resp.status_code == 201
    world = (await client.post("/api/worlds", json={"name": "Aria"})).json()
    entity = await _create(client, world, name="Frodo")

    upload = await client.post(
        f"/api/worlds/{world['id']}/entities/{entity['id']}/media",
        files={"file": ("portrait.png", _png(), "image/png")},
        data={"media_role": "portrait"},
    )
    assert upload.status_code == 201, upload.text
    media_id = upload.json()["id"]

    patched = await client.patch(
        f"/api/worlds/{world['id']}/entities/{entity['id']}",
        json={"summary": "Ring-bearer"},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["portrait_media_id"] == media_id


async def test_concurrent_creates_with_one_name_all_succeed(client, world) -> None:
    """unique_entity_slug is check-then-insert; the unique constraint is the
    real guard. Racing creates must retry the suffix, not 500 — duplicate
    entity NAMES are legal (the slug disambiguates)."""
    type_id = await _type_id(client, world, "creature")
    payload = {"entity_type_id": type_id, "name": "Dragon"}

    responses = await asyncio.gather(
        *(client.post(f"/api/worlds/{world['id']}/entities", json=payload) for _ in range(8))
    )

    assert [r.status_code for r in responses] == [201] * 8
    slugs = [r.json()["slug"] for r in responses]
    assert len(set(slugs)) == 8, f"slugs collided: {sorted(slugs)}"
