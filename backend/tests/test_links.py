import asyncio
import uuid

import httpx
from sqlalchemy import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, EntityMention
from tests.conftest import rows_held


async def _entity(client: httpx.AsyncClient, world: dict, key: str, name: str, **extra) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == key)
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name, **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _links(client, world, entity_id: str) -> dict:
    resp = await client.get(f"/api/worlds/{world['id']}/entities/{entity_id}/links")
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _backlinks(client, world, entity_id: str) -> list[dict]:
    resp = await client.get(f"/api/worlds/{world['id']}/entities/{entity_id}/backlinks")
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_links_split_resolved_and_unresolved(client, world) -> None:
    shire = await _entity(client, world, "place", "The Shire")
    sam = await _entity(client, world, "person", "Samwise Gamgee")
    frodo = await _entity(
        client,
        world,
        "person",
        "Frodo",
        body="Born in [[The Shire]]; friend of [[Samwise Gamgee|Sam]];"
        " haunted by [[Zirak-zigil]] and [[Azanulbizar]].",
    )
    links = await _links(client, world, frodo["id"])
    assert [(r["name"], r["entity"]["id"]) for r in links["resolved"]] == [
        ("Samwise Gamgee", sam["id"]),
        ("The Shire", shire["id"]),
    ]  # ordered by entity name
    assert links["unresolved"] == ["Azanulbizar", "Zirak-zigil"]  # alphabetical


async def test_backlinks_list_referencing_sources(client, world) -> None:
    shire = await _entity(client, world, "place", "The Shire")
    await _entity(client, world, "person", "Frodo", body="Born in [[The Shire]].")
    await _entity(client, world, "person", "Sam", body="Gardener of [[The Shire]].")
    await _entity(client, world, "person", "Boromir", body="Never went there.")
    backlinks = await _backlinks(client, world, shire["id"])
    assert [b["name"] for b in backlinks] == ["Frodo", "Sam"]


async def _mention(engine, world: dict, target: dict, names: list[str], **extra) -> None:
    """Entities whose text links to `target`, straight into the tables."""
    ids = [uuid.uuid4() for _ in names]
    async with AsyncSession(engine) as db:
        await db.execute(
            insert(Entity),
            [
                {
                    "id": id_,
                    "world_id": uuid.UUID(world["id"]),
                    "entity_type_id": uuid.UUID(target["entity_type_id"]),
                    "name": name,
                    "slug": id_.hex,
                    "body": f"[[{target['name']}]]",
                    **extra,
                }
                for id_, name in zip(ids, names, strict=True)
            ],
        )
        await db.execute(
            insert(EntityMention),
            [{"source_entity_id": id_, "target_entity_id": uuid.UUID(target["id"])} for id_ in ids],
        )
        await db.commit()


async def test_backlinks_stop_at_500_and_read_no_texts(
    client, world, anon, database_engine, executed_sql
) -> None:
    shire = await _entity(client, world, "place", "The Shire")
    names = [f"Hobbit {n:03}" for n in range(501)]
    await _mention(database_engine, world, shire, names[::-1])
    # Sorts first, but visitors neither see it nor get one backlink fewer.
    await _mention(database_engine, world, shire, ["A hidden one"], hidden_from_public=True)
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})

    executed_sql.clear()
    private = await _backlinks(client, world, shire["id"])
    public = await anon.get(f"/api/public/{world['slug']}/entities/{shire['slug']}")
    assert [b["name"] for b in private] == ["A hidden one", *names[:499]]
    assert [b["name"] for b in public.json()["backlinks"]] == names[:500]

    backlink_queries = [
        sql for sql, _ in executed_sql if "WHERE entity_mentions.target_entity_id =" in sql
    ]
    assert len(backlink_queries) == 2
    assert not any("entities.body" in sql for sql in backlink_queries)


async def test_public_backlinks_are_full_cards(client, world, anon) -> None:
    shire = await _entity(client, world, "place", "The Shire")
    sam = await _entity(
        client,
        world,
        "person",
        "Sam",
        summary="A gardener",
        body="Gardener of [[The Shire]].",
    )
    resp = await client.put(
        f"/api/worlds/{world['id']}/entities/{sam['id']}/tags",
        json={"names": ["ring-bearer", "hobbit"]},
    )
    assert resp.status_code == 200, resp.text
    await _entity(client, world, "person", "Tom", body="Knows [[The Shire]].")
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    page = await anon.get(f"/api/public/{world['slug']}/entities/{shire['slug']}")
    card, untagged = page.json()["backlinks"]
    assert card == {
        **{key: sam[key] for key in ("id", "slug", "name", "summary", "entity_type_id")},
        "tags": ["hobbit", "ring-bearer"],
        "portrait_media_id": None,
    }
    assert untagged["tags"] == []


async def test_backlinks_populate_when_unresolved_is_adopted(client, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo", body="Cousin of [[Merry]].")
    merry = await _entity(client, world, "person", "Merry")
    links = await _links(client, world, frodo["id"])
    assert links["unresolved"] == []
    assert links["resolved"][0]["entity"]["id"] == merry["id"]
    assert [b["id"] for b in await _backlinks(client, world, merry["id"])] == [frodo["id"]]


async def test_deleting_target_unresolves_the_mention(client, world) -> None:
    """Deleting the target entity converts the mention to unresolved rather
    than dropping it outright (wikilinks.unresolve_inbound_mentions) — the
    link survives as unresolved prose instead of vanishing. A subsequent
    save that repeats the same link text must not choke on the row already
    being unresolved."""
    merry = await _entity(client, world, "person", "Merry")
    frodo = await _entity(client, world, "person", "Frodo", body="Cousin of [[Merry]].")
    resp = await client.delete(f"/api/worlds/{world['id']}/entities/{merry['id']}")
    assert resp.status_code == 204
    links = await _links(client, world, frodo["id"])
    assert links == {"resolved": [], "unresolved": ["Merry"]}
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{frodo['id']}",
        json={"body": "Cousin of [[Merry]]. Still."},
    )
    assert resp.status_code == 200
    assert (await _links(client, world, frodo["id"]))["unresolved"] == ["Merry"]


async def test_links_isolated_between_worlds(client, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo", body="[[Sam]]")
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    resp = await client.get(f"/api/worlds/{other['id']}/entities/{frodo['id']}/links")
    assert resp.status_code == 404
    resp = await client.get(f"/api/worlds/{other['id']}/entities/{frodo['id']}/backlinks")
    assert resp.status_code == 404


async def test_non_member_gets_404(client, world) -> None:
    frodo = await _entity(client, world, "person", "Frodo")
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/register",
        json={
            "email": "ben@example.com",
            "password": "another fine passphrase",
            "display_name": "Ben",
        },
    )
    resp = await client.get(f"/api/worlds/{world['id']}/entities/{frodo['id']}/links")
    assert resp.status_code == 404


async def test_deleting_two_entities_that_mention_each_other_at_once(
    client, database_engine, world
) -> None:
    frodo = await _entity(client, world, "person", "Frodo", body="Friend of [[Sam]].")
    sam = await _entity(client, world, "person", "Sam", body="Friend of [[Frodo]].")
    urls = [f"/api/worlds/{world['id']}/entities/{entity['id']}" for entity in (frodo, sam)]

    # Lets both get as far as they can without deleting the entity itself.
    held = "SELECT 1 FROM entities WHERE world_id = :world FOR KEY SHARE"
    async with rows_held(database_engine, held, world=world["id"]) as until_waiting:
        deletes = [asyncio.create_task(client.delete(url)) for url in urls]
        await until_waiting(2)

    assert [resp.status_code for resp in await asyncio.gather(*deletes)] == [204, 204]
