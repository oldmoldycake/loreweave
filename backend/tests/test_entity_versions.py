"""Version history: what's kept, when, for whom, and what it says later."""

import asyncio
import uuid

from sqlalchemy import text

from app.services.dates import DATE_FIELDS
from tests.conftest import BOB_USER


async def _type_id(client, world, key="person") -> str:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    return next(t["id"] for t in types if t["key"] == key)


async def _create(client, world, **fields) -> str:
    """Returns the entity's URL."""
    url = f"/api/worlds/{world['id']}/entities"
    body = {"entity_type_id": await _type_id(client, world), "name": "Frodo", **fields}
    resp = await client.post(url, json=body)
    assert resp.status_code == 201, resp.text
    return f"{url}/{resp.json()['id']}"


async def _edit(client, entity, **fields) -> dict:
    resp = await client.patch(entity, json=fields)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _list(client, entity, **params) -> list[dict]:
    resp = await client.get(f"{entity}/versions", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()["items"]


async def _version(client, entity, number) -> dict:
    resp = await client.get(f"{entity}/versions/{number}")
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _field(client, world, label="Age", field_type="number", config=None) -> str:
    type_id = await _type_id(client, world)
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities/types/{type_id}/fields",
        json={"label": label, "field_type": field_type, "config": config or {}},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def test_every_save_that_changes_something_is_kept(client, world, active_eras) -> None:
    age = await _field(client, world)
    ce = (await active_eras(world["id"]))["CE"]
    entity = await _create(client, world, body="A hobbit.", custom_fields={age: 33})
    await _edit(client, entity, body="A ring-bearer.", dev_notes="Leaves in the end.")
    await _edit(client, entity, body="A ring-bearer.")  # the same again
    await _edit(client, entity, hidden_from_public=True)
    await client.put(f"{entity}/tags", json={"names": ["hobbit"]})
    await _edit(
        client, entity, name="Frodo Baggins", summary="Of the Shire", custom_fields={age: 50}
    )
    place = await _type_id(client, world, "place")
    await _edit(client, entity, entity_type_id=place, start_era_id=ce, start_year=3018)

    versions = await _list(client, entity)
    assert [(v["number"], v["changes"]) for v in versions] == [
        (4, ["type", "custom_fields", "dates"]),  # another type has other fields
        (3, ["name", "summary", "custom_fields"]),
        (2, ["body", "dev_notes"]),
        (1, []),
    ]
    assert {v["author"] for v in versions} == {"Ana"}
    current = (await client.get(entity)).json()
    assert versions[0]["created_at"] == current["updated_at"]

    second = await _version(client, entity, 2)
    assert second["body"] == "A ring-bearer."
    assert second["dev_notes"] == "Leaves in the end."
    assert second["custom_fields"] == {age: 33}
    assert second["previous"]["body"] == "A hobbit."
    assert (await _version(client, entity, 1))["previous"] is None
    newest = await _version(client, entity, 4)
    assert {k: current[k] for k in newest["previous"]} == {k: newest[k] for k in newest["previous"]}


async def test_a_text_from_before_the_history_is_kept_too(client, world, database_engine) -> None:
    entity = await _create(client, world, body="Written long ago.")
    async with database_engine.begin() as conn:
        await conn.execute(text("DELETE FROM entity_versions"))
    written = (await client.get(entity)).json()["updated_at"]
    assert await _list(client, entity) == []

    await _edit(client, entity, body="")
    versions = await _list(client, entity)
    assert [(v["number"], v["author"], v["changes"]) for v in versions] == [
        (2, "Ana", ["body"]),
        (1, None, []),
    ]
    assert versions[1]["created_at"] == written
    assert (await _version(client, entity, 1))["body"] == "Written long ago."


async def test_batch_edits_and_copies(client, world) -> None:
    age = await _field(client, world)
    old, young = [await _create(client, world, custom_fields={age: n}) for n in (50, 33)]
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities/batch",
        json={
            "operation": "set_field",
            "entity_ids": [url.rsplit("/", 1)[1] for url in (old, young)],
            "field_definition_id": age,
            "value": 50,
        },
    )
    assert resp.status_code == 200, resp.text
    assert len(await _list(client, old)) == 1  # it was 50 already
    assert [v["changes"] for v in await _list(client, young)] == [["custom_fields"], []]

    copy = (await client.post(f"{young}/duplicate")).json()
    copied = await _list(client, f"/api/worlds/{world['id']}/entities/{copy['id']}")
    assert [(v["number"], v["author"]) for v in copied] == [(1, "Ana")]


async def test_only_editors_see_it(client, world, bob, anon, grant_role) -> None:
    entity = await _create(client, world, dev_notes="Dies in book two.")
    bob_client, bob_user = bob
    urls = (f"{entity}/versions", f"{entity}/versions/1")
    for url in urls:
        assert (await anon.get(url)).status_code == 401
        assert (await bob_client.get(url)).status_code == 404
    await grant_role(world["id"], bob_user["id"], "viewer")
    for url in urls:
        assert (await bob_client.get(url)).status_code == 403


async def test_who_wrote_it(client, world, bob, grant_role) -> None:
    entity = await _create(client, world)
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "editor")
    await _edit(bob_client, entity, body="By Bob.")
    assert [v["author"] for v in await _list(client, entity)] == ["Bob", "Ana"]
    resp = await bob_client.post(
        "/api/auth/delete-account", json={"password": BOB_USER["password"]}
    )
    assert resp.status_code == 204, resp.text
    assert [v["author"] for v in await _list(client, entity)] == [None, "Ana"]
    assert (await _version(client, entity, 2))["body"] == "By Bob."


async def test_what_is_not_there(client, world) -> None:
    entity = await _create(client, world)
    other = (await client.post("/api/worlds", json={"name": "Other"})).json()
    base, entity_id = entity.rsplit("/", 1)
    assert (await client.get(f"{entity}/versions/2")).status_code == 404
    assert (await client.get(f"{base}/{uuid.uuid4()}/versions")).status_code == 404
    for path in ("versions", "versions/1"):
        elsewhere = f"/api/worlds/{other['id']}/entities/{entity_id}/{path}"
        assert (await client.get(elsewhere)).status_code == 404
    for number in ("0", "3000000000", "latest"):
        assert (await client.get(f"{entity}/versions/{number}")).status_code == 422


async def test_pages(client, world) -> None:
    entity = await _create(client, world)
    for n in range(4):
        await _edit(client, entity, summary=str(n))
    page = (await client.get(f"{entity}/versions", params={"limit": 2, "offset": 2})).json()
    assert page["total"] == 5
    # Compared with the version before, also when that's on the next page.
    assert [(v["number"], v["changes"]) for v in page["items"]] == [
        (3, ["summary"]),
        (2, ["summary"]),
    ]
    past = (await client.get(f"{entity}/versions", params={"offset": 10**12})).json()
    assert past == {"items": [], "total": 5}


async def test_two_saves_at_once_both_count(client, world) -> None:
    entity = await _create(client, world)
    await asyncio.gather(
        *(_edit(client, entity, summary=str(n)) for n in range(4)),
        *(_edit(client, entity, body=str(n)) for n in range(4)),
    )
    versions = await _list(client, entity)
    assert [v["number"] for v in versions] == list(range(9, 0, -1))
    # Each is based on the one before, so none undid another.
    assert all(len(v["changes"]) == 1 for v in versions[:-1])
    current = (await client.get(entity)).json()
    newest = await _version(client, entity, 9)
    assert (newest["summary"], newest["body"]) == (current["summary"], current["body"])


async def test_old_versions_outlive_types_and_fields(client, world) -> None:
    types = f"/api/worlds/{world['id']}/entities/types"
    ship = (await client.post(types, json={"name": "Ship"})).json()["id"]
    age = await _field(client, world)
    entity = await _create(client, world, custom_fields={age: 33})
    await _edit(client, entity, entity_type_id=ship)
    await _edit(client, entity, entity_type_id=await _type_id(client, world))
    # An old version doesn't keep a type from being deleted.
    assert (await client.delete(f"{types}/{ship}")).status_code == 204
    assert (await _version(client, entity, 2))["entity_type_id"] is None
    assert (await _version(client, entity, 1))["custom_fields"] == {age: 33}
    person = await _type_id(client, world)
    assert (await client.delete(f"{types}/{person}/fields/{age}")).status_code == 204
    assert (await _version(client, entity, 1))["custom_fields"] == {}


async def test_dates_follow_the_calendar(client, world, active_eras) -> None:
    eras = await active_eras(world["id"])
    entity = await _create(client, world, start_era_id=eras["CE"], start_year=5, start_month=2)
    await _edit(client, entity, start_year=1, start_month=1)
    calendars = f"/api/worlds/{world['id']}/calendars"
    target = {
        **{"name": "Short", "description": "", "anchor_day_offset": 0, "epoch_weekday": 0},
        "eras": [{"name": "Now", "abbreviation": "N", "year_count": 100, "counts_backward": False}],
        "months": [{"name": "Only", "day_count": 10, "is_intercalary": False}],
        **{"weekdays": [], "leap_rules": []},
    }
    new = (await client.post(calendars, json=target)).json()
    resp = await client.post(f"{calendars}/{new['id']}/activate")
    # The old version isn't counted, and can't stop it: its year 5 is past the end.
    assert (resp.status_code, resp.json()["converted_dates"]) == (200, 1), resp.text
    current = (await client.get(entity)).json()
    # The middle of a month of 31 days, in a calendar with 10 to a year.
    assert (current["start_era_id"], current["start_year"]) == (new["eras"][0]["id"], 2)
    newest, first = [await _version(client, entity, n) for n in (2, 1)]
    assert {k: newest[k] for k in DATE_FIELDS} == {k: current[k] for k in DATE_FIELDS}
    assert (first["start_era_id"], first["start_year"], first["start_month"]) == (eras["CE"], 5, 2)

    # And back: now that's a date again.
    old = next(c for c in (await client.get(calendars)).json() if c["id"] != new["id"])
    assert (await client.post(f"{calendars}/{old['id']}/activate")).status_code == 200
    assert (await _version(client, entity, 1))["start_era_id"] == eras["CE"]
    assert (await _version(client, entity, 2))["start_era_id"] == eras["CE"]


async def test_an_old_date_the_calendar_no_longer_has(client, world, active_eras) -> None:
    eras = await active_eras(world["id"])
    last_day = {"start_year": 5, "start_month": 12, "start_day": 31}
    entity = await _create(client, world, start_era_id=eras["CE"], **last_day)
    await _edit(client, entity, start_era_id=None, **dict.fromkeys(last_day))
    calendars = f"/api/worlds/{world['id']}/calendars"
    [old] = (await client.get(calendars)).json()
    definition = {
        k: old[k] for k in old if k not in ("id", "is_active", "created_at", "updated_at")
    }
    *months, last = old["months"]
    short = {**definition, "months": [*months, {**last, "day_count": 30}]}
    # Only what entities say now stands in the way of that.
    resp = await client.patch(f"{calendars}/{old['id']}", json=short)
    assert resp.status_code == 200, resp.text
    parts = {
        name: [{k: v for k, v in part.items() if k != "id"} for part in short[name]]
        for name in ("eras", "months")
    }
    resp = await client.post(calendars, json={**short, "name": "Another", **parts})
    assert resp.status_code == 201, resp.text
    new = resp.json()
    resp = await client.post(f"{calendars}/{new['id']}/activate")
    assert resp.status_code == 200, resp.text
    first = await _version(client, entity, 1)
    assert {k: first[k] for k in last_day} == last_day
    assert first["start_era_id"] == eras["CE"]


async def test_deleting_an_entity_or_its_world_takes_the_history(
    client, world, database_engine
) -> None:
    async def count() -> int:
        async with database_engine.connect() as conn:
            return (await conn.execute(text("SELECT count(*) FROM entity_versions"))).scalar_one()

    first, second = await _create(client, world), await _create(client, world)
    await _edit(client, first, body="More.")
    assert await count() == 3
    assert (await client.delete(first)).status_code == 204
    assert await count() == 1
    assert (await client.delete(f"/api/worlds/{world['id']}")).status_code == 204
    assert await count() == 0
    assert (await client.get(f"{second}/versions")).status_code == 404
