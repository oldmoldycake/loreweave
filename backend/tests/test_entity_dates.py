"""Entity in-world dates, v1.5: era-qualified, validated against the world's
ACTIVE calendar (Simple Reckoning for fresh worlds), cleared by explicit null."""

import uuid

from sqlalchemy import text


async def _event_type_id(client, world) -> str:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    return next(t["id"] for t in types if t["key"] == "event")


async def _create(client, world, name="The Sundering", **extra):
    return await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={
            "entity_type_id": await _event_type_id(client, world),
            "name": name,
            **extra,
        },
    )


async def test_create_with_dates_roundtrips(client, world, active_eras):
    eras = await active_eras(world["id"])
    resp = await _create(
        client,
        world,
        start_era_id=eras["BE"],
        start_year=1,
        end_era_id=eras["CE"],
        end_year=1,
        end_month=2,
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["start_era_id"] == eras["BE"]
    assert body["start_year"] == 1
    assert body["start_month"] is None
    assert body["end_era_id"] == eras["CE"]
    assert body["end_month"] == 2
    # undated create defaults every part (era ids included) to null
    resp = await _create(client, world, name="Undated")
    assert resp.status_code == 201
    assert all(
        resp.json()[f] is None
        for f in (
            "start_era_id",
            "start_year",
            "start_month",
            "start_day",
            "end_era_id",
            "end_year",
            "end_month",
            "end_day",
        )
    )


async def test_hierarchy_and_calendar_validation(client, world, active_eras):
    eras = await active_eras(world["id"])
    ce = eras["CE"]
    cases = [
        ({"start_year": 5}, "year requires"),  # no era
        ({"start_era_id": ce}, "era requires"),  # no year
        ({"start_era_id": ce, "start_year": 5, "start_day": 3}, "day requires"),
        ({"start_era_id": ce, "start_year": 5, "start_month": 13}, "unknown month"),
        ({"start_era_id": ce, "start_year": 5, "start_month": 1, "start_day": 32}, "has 31 days"),
        ({"start_era_id": ce, "start_year": 0}, "1 or greater"),
        ({"start_era_id": str(uuid.uuid4()), "start_year": 5}, "choose the start date again"),
        (
            {"start_era_id": ce, "start_year": 5, "end_era_id": str(uuid.uuid4()), "end_year": 6},
            "choose the end date again",
        ),
    ]
    for extra, fragment in cases:
        resp = await _create(client, world, **extra)
        assert resp.status_code == 422, (extra, resp.text)
        assert fragment in resp.json()["detail"], (extra, resp.json())


async def test_foreign_world_era_rejected(client, bob, world, active_eras):
    """An era id from ANOTHER world's calendar is 422 — dates are stored in
    THIS world's active calendar only."""
    bob_client, _ = bob
    resp = await bob_client.post("/api/worlds", json={"name": "Bobland"})
    assert resp.status_code == 201
    bob_eras = await active_eras(resp.json()["id"])
    resp = await _create(client, world, start_era_id=bob_eras["CE"], start_year=5)
    assert resp.status_code == 422
    assert resp.json()["detail"] == (
        "The world's calendar has changed — choose the start date again"
    )


async def test_end_before_start_rejected_across_eras(client, world, active_eras):
    eras = await active_eras(world["id"])
    resp = await _create(
        client,
        world,
        start_era_id=eras["CE"],
        start_year=5,
        end_era_id=eras["BE"],
        end_year=5,  # BE 5 is long before CE 5
    )
    assert resp.status_code == 422
    resp = await _create(
        client,
        world,
        start_era_id=eras["BE"],
        start_year=5,
        end_era_id=eras["CE"],
        end_year=5,  # spanning the epoch is fine
    )
    assert resp.status_code == 201


async def test_year_above_int32_is_rejected(client, world, active_eras):
    """Year columns are int4 and validate_date only bounds years against a
    CLOSED era's year_count — on an open-ended era (CE, year_count=None in
    the default Simple Reckoning calendar) an out-of-range year reached the
    INSERT and surfaced as an uncaught DataError."""
    eras = await active_eras(world["id"])
    resp = await _create(
        client,
        world,
        start_era_id=eras["CE"],
        start_year=3_000_000_000,
    )
    assert resp.status_code == 422


async def test_patch_dates_and_merged_range_validation(client, world, active_eras):
    eras = await active_eras(world["id"])
    ce = eras["CE"]
    created = (
        await _create(
            client,
            world,
            start_era_id=ce,
            start_year=500,
            end_era_id=ce,
            end_year=510,
        )
    ).json()
    url = f"/api/worlds/{world['id']}/entities/{created['id']}"
    # merged validation: new end must not precede the EXISTING start
    assert (await client.patch(url, json={"end_year": 499})).status_code == 422
    # explicit null clears — era and year clear together (completeness)
    resp = await client.patch(url, json={"end_era_id": None, "end_year": None})
    assert resp.status_code == 200
    assert resp.json()["end_year"] is None
    assert resp.json()["end_era_id"] is None
    assert resp.json()["start_year"] == 500  # untouched fields survive
    # clearing the year but keeping the era is incomplete → 422
    assert (await client.patch(url, json={"start_year": None})).status_code == 422
    # with the end cleared, a later end is accepted again
    assert (await client.patch(url, json={"end_era_id": ce, "end_year": 505})).status_code == 200


async def test_the_end_may_be_the_year_of_the_start(client, world, active_eras):
    ce = (await active_eras(world["id"]))["CE"]
    may_1000 = {"start_era_id": ce, "start_year": 1000, "start_month": 5}
    resp = await _create(client, world, **may_1000, end_era_id=ce, end_year=1000)
    assert resp.status_code == 201, resp.text
    resp = await _create(client, world, **may_1000, end_era_id=ce, end_year=999)
    assert resp.status_code == 422
    assert resp.json()["detail"] == "End date precedes start date"


async def test_dates_are_only_checked_when_they_change(client, database_engine, world, active_eras):
    """The stored range ends before it starts. That's no reason to refuse text."""
    ce = (await active_eras(world["id"]))["CE"]
    created = (
        await _create(client, world, start_era_id=ce, start_year=500, end_era_id=ce, end_year=510)
    ).json()
    async with database_engine.begin() as conn:
        await conn.execute(
            text("UPDATE entities SET end_year = 490 WHERE id = :id"), {"id": created["id"]}
        )
    url = f"/api/worlds/{world['id']}/entities/{created['id']}"
    resp = await client.patch(url, json={"body": "A new paragraph."})
    assert resp.status_code == 200, resp.text
    assert resp.json()["body"] == "A new paragraph."
    assert (resp.json()["start_year"], resp.json()["end_year"]) == (500, 490)

    # One date field is enough to check all of them, and to put them right.
    resp = await client.patch(url, json={"body": "Another.", "end_year": 495})
    assert resp.status_code == 422
    assert resp.json()["detail"] == "End date precedes start date"
    resp = await client.patch(url, json={"end_year": 500})
    assert resp.status_code == 200
    assert resp.json()["body"] == "A new paragraph."
