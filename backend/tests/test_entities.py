import io

import httpx
from PIL import Image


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
