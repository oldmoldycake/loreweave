import asyncio

import pytest
from sqlalchemy.ext.asyncio import AsyncEngine

from app.services.entities import slug_fits
from app.services.slugs import slugify_key
from tests.conftest import rows_held


def test_slugify_key_normalizes() -> None:
    assert slugify_key("The Shire!", "x") == "the-shire"
    assert slugify_key("  Ærø  ", "x") == "r"  # non-ascii folds away
    assert slugify_key("!!!", "field") == "field"  # fallback


@pytest.mark.parametrize(
    ("slug", "name", "fits"),
    [
        ("mira", "Mira", True),
        ("mira-2", "Mira!", True),
        ("mira-12", "mira", True),
        ("mira-of-aldmoor", "Mira", False),
        ("mira-2-3", "Mira", False),
        ("mira-", "Mira", False),
        ("mir", "Mira", False),
        ("mira-2", "Mira 2", True),
        ("mira", "Mira 2", False),
        ("entity", "Мира", True),
        ("entity-7", "Мира", True),
        ("a" * 200 + "-2", "a" * 200, True),
    ],
)
def test_which_slugs_fit_a_name(slug: str, name: str, fits: bool) -> None:
    assert slug_fits(slug, name) is fits


# --- the address of an entity ----------------------------------------------


async def _create(client, world, name: str, **fields) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": types[0]["id"], "name": name, **fields},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _url(world, entity) -> str:
    return f"/api/worlds/{world['id']}/entities/{entity['id']}"


async def _edit(client, world, entity, **fields) -> dict:
    resp = await client.patch(_url(world, entity), json=fields)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _publish(client, world) -> None:
    resp = await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    assert resp.status_code == 200, resp.text


def _address(entity: dict) -> tuple[str, bool]:
    return entity["slug"], entity["slug_outdated"]


async def test_the_slug_follows_the_name_while_visitors_cannot_see_the_entity(
    client, world, anon
) -> None:
    """Also if it is shown with the same save, and for the copy of a hidden
    one, which is hidden too."""
    kael = await _create(client, world, "Kael, Secret Heir")
    assert _address(await _edit(client, world, kael, name="Kael")) == ("kael", False)

    await _publish(client, world)
    king = await _create(client, world, "The Masked King", hidden_from_public=True)
    assert _address(await _edit(client, world, king, name="The King")) == ("the-king", False)
    copy = (await client.post(f"{_url(world, king)}/duplicate")).json()
    assert _address(copy) == ("the-king-copy", False)
    shown = await _edit(client, world, copy, name="Mira", hidden_from_public=False)
    assert _address(shown) == ("mira", False)

    public = f"/api/public/{world['slug']}/entities"
    listed = (await anon.get(public)).json()["items"]
    assert [entity["slug"] for entity in listed] == ["kael", "mira"]
    assert (await anon.get(f"{public}/mira")).json()["name"] == "Mira"


async def test_the_slug_of_a_visible_entity_changes_only_when_asked_to(client, world, anon) -> None:
    sam = await _create(client, world, "Samwise", summary="A gardener")
    await _create(client, world, "Rosie", body="Waits for [[Sam]].")
    await _publish(client, world)
    # Visitors could see it until this save.
    renamed = await _edit(client, world, sam, name="Sam", hidden_from_public=True)
    assert _address(renamed) == ("samwise", True)
    await _edit(client, world, sam, hidden_from_public=False)
    public = f"/api/public/{world['slug']}/entities"
    assert (await anon.get(f"{public}/samwise")).json()["name"] == "Sam"
    before = (await client.get(_url(world, sam))).json()
    assert _address(before) == ("samwise", True)
    versions = (await client.get(f"{_url(world, sam)}/versions")).json()

    resp = await client.post(f"{_url(world, sam)}/slug")
    assert resp.status_code == 200, resp.text
    # Nothing else changes, and it isn't an edit.
    assert resp.json() == before | {"slug": "sam", "slug_outdated": False}
    assert (await client.get(_url(world, sam))).json() == resp.json()
    assert (await client.get(f"{_url(world, sam)}/versions")).json() == versions

    assert (await anon.get(f"{public}/samwise")).status_code == 404
    assert (await anon.get(f"{public}/sam")).json()["name"] == "Sam"
    links = (await anon.get(f"{public}/rosie")).json()["links"]
    assert links == [{"name": "Sam", "slug": "sam"}]
    found = (await anon.get(f"/api/public/{world['slug']}/search?q=gardener")).json()
    assert [entity["slug"] for entity in found] == ["sam"]


async def test_a_slug_that_still_fits_the_name_stays(client, world) -> None:
    await _create(client, world, "Mira")
    second = await _create(client, world, "Mira")
    assert second["slug"] == "mira-2"
    assert _address(await _edit(client, world, second, name="Mira!")) == ("mira-2", False)
    resp = await client.post(f"{_url(world, second)}/slug")
    assert (resp.status_code, _address(resp.json())) == (200, ("mira-2", False))


async def test_only_editors_change_the_slug(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    sam = await _create(client, world, "Sam")
    url = f"{_url(world, sam)}/slug"
    assert (await bob_client.post(url)).status_code == 404
    await grant_role(world["id"], bob_user["id"], "viewer")
    assert (await bob_client.post(url)).status_code == 403
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    assert (await client.post(f"{_url(other, sam)}/slug")).status_code == 404


# --- at the same time ------------------------------------------------------

HOLD_ENTITIES = "SELECT 1 FROM entities WHERE world_id = :world FOR UPDATE"


async def _sent_at_once(engine: AsyncEngine, world, *requests) -> list[dict]:
    """None of them gets beyond the entities before all have begun."""
    async with rows_held(engine, HOLD_ENTITIES, world=world["id"]) as until_waiting:
        sent = [asyncio.create_task(request) for request in requests]
        await until_waiting(len(sent))
    answers = await asyncio.gather(*sent)
    assert [resp.status_code for resp in answers] == [200] * len(sent), answers[-1].text
    return [resp.json() for resp in answers]


async def test_entities_that_get_one_name_at_once_all_get_a_slug(
    client, world, database_engine, active_eras
) -> None:
    """And all that was saved with the name."""
    names = ["Ana", "Ben", "Cleo", "Dov"]
    entities = [await _create(client, world, name) for name in names]
    date = {"start_era_id": (await active_eras(world["id"]))["CE"], "start_year": 5}
    saved = [{"name": "Mira", "body": f"Once {name}.", **date} for name in names]
    renames = [
        client.patch(_url(world, entity), json=fields)
        for entity, fields in zip(entities, saved, strict=True)
    ]
    answers = await _sent_at_once(database_engine, world, *renames)
    assert {entity["slug"] for entity in answers} == {"mira", "mira-2", "mira-3", "mira-4"}
    for entity, fields in zip(entities, saved, strict=True):
        newest = f"{_url(world, entity)}/versions/2"
        for url in (_url(world, entity), newest):
            assert fields.items() <= (await client.get(url)).json().items()


async def test_slugs_updated_at_once_are_different(client, world, database_engine) -> None:
    entities = [await _create(client, world, name) for name in ("Ana", "Ben")]
    await _publish(client, world)
    for entity in entities:
        await _edit(client, world, entity, name="Mira")
    updates = [client.post(f"{_url(world, entity)}/slug") for entity in entities]
    answers = await _sent_at_once(database_engine, world, *updates)
    assert {entity["slug"] for entity in answers} == {"mira", "mira-2"}


@pytest.mark.parametrize("by", ["rename", "update"])
async def test_a_slug_that_a_new_entity_is_just_getting_is_taken(
    client, world, database_engine, by
) -> None:
    """Nothing else of a rename is lost by trying again."""
    entity = await _create(client, world, "Ana")
    if by == "update":
        await _publish(client, world)
        await _edit(client, world, entity, name="Mira")
    being_made = (
        "INSERT INTO entities (id, world_id, entity_type_id, name, slug, summary, body, dev_notes)"
        " SELECT gen_random_uuid(), world_id, entity_type_id, 'Mira', 'mira', '', '', ''"
        " FROM entities WHERE id = :id"
    )
    fields = {"name": "Mira", "summary": "A diver", "body": "Once Ana."}
    async with rows_held(database_engine, being_made, id=entity["id"]) as until_waiting:
        request = (
            client.patch(_url(world, entity), json=fields)
            if by == "rename"
            else client.post(f"{_url(world, entity)}/slug")
        )
        change = asyncio.create_task(request)
        await until_waiting(1)
    resp = await change
    assert resp.status_code == 200, resp.text
    assert _address(resp.json()) == ("mira-2", False)
    stored = (await client.get(_url(world, entity))).json()
    assert stored == resp.json()
    if by == "rename":
        assert fields.items() <= stored.items()


async def test_a_rename_waits_for_a_world_that_is_being_published(
    client, world, database_engine
) -> None:
    """By the time of the rename, visitors can see the entity."""
    sam = await _create(client, world, "Samwise")
    published = "UPDATE worlds SET published = true WHERE id = :id"
    async with rows_held(database_engine, published, id=world["id"]) as until_waiting:
        rename = asyncio.create_task(client.patch(_url(world, sam), json={"name": "Sam"}))
        await until_waiting(1)
    assert _address((await rename).json()) == ("samwise", True)


async def test_a_world_is_published_only_after_a_rename_that_has_begun(
    client, world, database_engine
) -> None:
    sam = await _create(client, world, "Samwise")
    async with rows_held(database_engine, HOLD_ENTITIES, world=world["id"]) as until_waiting:
        rename = asyncio.create_task(client.patch(_url(world, sam), json={"name": "Sam"}))
        await until_waiting(1)
        publish = asyncio.create_task(_publish(client, world))
        await until_waiting(2)
    await publish
    assert _address((await rename).json()) == ("sam", False)


HOLD_MENTIONS = (
    "SELECT 1 FROM entity_mentions m JOIN entities e ON e.id = m.source_entity_id"
    " WHERE e.world_id = :world FOR UPDATE OF m"
)


async def test_a_rename_and_a_save_of_a_text_that_links_to_the_entity(
    client, world, database_engine
) -> None:
    """Both change what links that text has, and neither may hold what the other
    one still needs."""
    sam = await _create(client, world, "Samwise")
    rosie = await _create(client, world, "Rosie", body="Waits for [[Samwise]].")
    async with rows_held(database_engine, HOLD_MENTIONS, world=world["id"]) as until_waiting:
        body = "Still waits for [[Samwise]]."
        save = asyncio.create_task(client.patch(_url(world, rosie), json={"body": body}))
        await until_waiting(1)
        rename = asyncio.create_task(client.patch(_url(world, sam), json={"name": "Sam"}))
        await until_waiting(2)
    answers = [await save, await rename]
    assert [resp.status_code for resp in answers] == [200, 200]
    assert answers[1].json()["slug"] == "sam"


async def test_renaming_two_entities_that_link_to_each_other_at_once(
    client, world, database_engine
) -> None:
    sam = await _create(client, world, "Samwise", body="Loves [[Rosie]].")
    rosie = await _create(client, world, "Rosie", body="Loves [[Samwise]].")
    async with rows_held(database_engine, HOLD_MENTIONS, world=world["id"]) as until_waiting:
        changes = [(sam, "Sam", "Marries [[Rosie]]."), (rosie, "Rose", "Marries [[Samwise]].")]
        renames = [
            asyncio.create_task(
                client.patch(_url(world, entity), json={"name": name, "body": body})
            )
            for entity, name, body in changes
        ]
        await until_waiting(2)
    answers = await asyncio.gather(*renames)
    assert [resp.status_code for resp in answers] == [200, 200]
    assert [resp.json()["slug"] for resp in answers] == ["sam", "rose"]


@pytest.mark.parametrize("by", ["create", "duplicate"])
@pytest.mark.parametrize(
    ("name", "slugs"),
    [("Sam", ["sam", "mira-copy"]), ("Mira (copy)", ["mira-copy", "mira-copy-2"])],
)
async def test_a_rename_and_a_new_entity_at_once(
    client, world, database_engine, name, slugs, by
) -> None:
    """The new one links to the entity that is renamed, a text already links to
    both, and they may even get the same name."""
    body = "Married [[Samwise]]."
    sam = await _create(client, world, "Samwise")
    mira = await _create(client, world, "Mira", body=body)
    rosie = await _create(client, world, "Rosie", body="Knows [[Samwise]] and [[Mira (copy)]].")
    # Both change it, and the rename is the first to get it.
    held = "SELECT 1 FROM entity_mentions WHERE unresolved_name = 'Mira (copy)' FOR UPDATE"
    async with rows_held(database_engine, held) as until_waiting:
        rename = asyncio.create_task(client.patch(_url(world, sam), json={"name": name}))
        await until_waiting(1)
        if by == "create":
            fields = {"entity_type_id": mira["entity_type_id"], "name": "Mira (copy)", "body": body}
            request = client.post(f"/api/worlds/{world['id']}/entities", json=fields)
        else:
            request = client.post(f"{_url(world, mira)}/duplicate")
        new = asyncio.create_task(request)
        await until_waiting(2)
    answers = [await rename, await new]
    assert [resp.status_code for resp in answers] == [200, 201]
    renamed, made = [resp.json() for resp in answers]
    assert [renamed["slug"], made["slug"]] == slugs
    links = (await client.get(f"{_url(world, rosie)}/links")).json()
    target = made if name == "Sam" else renamed
    assert [link["entity"]["id"] for link in links["resolved"]] == [target["id"]]
    assert links["unresolved"] == ["Samwise"]
