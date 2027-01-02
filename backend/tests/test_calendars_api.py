"""Calendar CRUD: nested create, wholesale PATCH diffed in place (kept eras
and months keep their ids, and stored dates their month), breaking edits 409
with affected counts, activate converts every stored date through the shared
day-axis in one transaction, which saves with dates wait for."""

import asyncio
import uuid

import pytest
from sqlalchemy import inspect, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Entity,
    EntityType,
    EntityVersion,
    MapFeature,
    Relationship,
    RelationshipType,
    User,
    World,
    WorldMap,
)
from app.services import calendar_store
from app.services.dates import DATE_FIELDS
from tests.conftest import rows_held
from tests.test_calendar_engine import FIXTURES


def _tally_payload() -> dict:
    """Bespoke definition (mirrors the engine fixture): backward first era,
    closed middle era, intercalary months, stacking leap rules."""
    return {
        "name": "Tally of the Weave",
        "description": "The weavers' reckoning.",
        "anchor_day_offset": 0,
        "epoch_weekday": 2,
        "eras": [
            {
                "name": "Dawn Years",
                "abbreviation": "DY",
                "year_count": None,
                "counts_backward": True,
            },
            {
                "name": "First Weave",
                "abbreviation": "FW",
                "year_count": 300,
                "counts_backward": False,
            },
            {
                "name": "Second Weave",
                "abbreviation": "SW",
                "year_count": None,
                "counts_backward": False,
            },
        ],
        "months": [
            {"name": "Deepwinter", "day_count": 30, "is_intercalary": False},
            {"name": "Midwinter Rest", "day_count": 1, "is_intercalary": True},
            {"name": "Thaw", "day_count": 31, "is_intercalary": False},
            {"name": "Seedfall", "day_count": 30, "is_intercalary": False},
            {"name": "Highsun", "day_count": 32, "is_intercalary": False},
            {"name": "Feast of the Loom", "day_count": 2, "is_intercalary": True},
            {"name": "Harvest", "day_count": 30, "is_intercalary": False},
            {"name": "Duskfall", "day_count": 30, "is_intercalary": False},
        ],
        "weekdays": ["Spindle", "Warp", "Weft", "Dye", "Loom", "Rest"],
        "leap_rules": [
            {"every_n_years": 5, "month_index": 5, "day_delta": 1},
            {"every_n_years": 25, "month_index": 5, "day_delta": -1},
        ],
    }


def _gregorian_payload() -> dict:
    spec = FIXTURES["calendars"]["gregorian"]
    return {
        **{key: spec[key] for key in ("anchor_day_offset", "epoch_weekday", "eras", "weekdays")},
        "name": "Gregorian",
        "months": [
            {"name": name, "day_count": days, "is_intercalary": intercalary}
            for name, days, intercalary in spec["months"]
        ],
        "leap_rules": [
            {"every_n_years": years, "month_index": month, "day_delta": days}
            for years, month, days in spec["leap_rules"]
        ],
    }


async def _get_calendars(client, wid) -> list[dict]:
    resp = await client.get(f"/api/worlds/{wid}/calendars")
    assert resp.status_code == 200, resp.text
    return resp.json()


def _as_payload(cal: dict) -> dict:
    """CalendarOut -> CalendarPayload (wholesale PATCH round-trip shape).
    Era and month ids are KEPT — that is how the diff knows which rows survive."""
    return {
        "name": cal["name"],
        "description": cal["description"],
        "anchor_day_offset": cal["anchor_day_offset"],
        "epoch_weekday": cal["epoch_weekday"],
        "eras": [
            {
                "id": e["id"],
                "name": e["name"],
                "abbreviation": e["abbreviation"],
                "year_count": e["year_count"],
                "counts_backward": e["counts_backward"],
            }
            for e in cal["eras"]
        ],
        "months": [
            {
                "id": m["id"],
                "name": m["name"],
                "day_count": m["day_count"],
                "is_intercalary": m["is_intercalary"],
            }
            for m in cal["months"]
        ],
        "weekdays": cal["weekdays"],
        "leap_rules": cal["leap_rules"],
    }


def _as_new(cal: dict) -> dict:
    """The payload for another calendar like this one: its parts are new."""
    payload = _as_payload(cal)
    for part in (*payload["eras"], *payload["months"]):
        del part["id"]
    return payload


def _with_months(cal: dict, months: list[dict]) -> dict:
    """The payload to give `cal` these months, its own or new ones, in this
    order. Leap rules stay with their month, and go if that's gone."""
    order = [month.get("id") for month in months]
    rules = [(rule, cal["months"][rule["month_index"]]["id"]) for rule in cal["leap_rules"]]
    return _as_payload(cal) | {
        "months": months,
        "leap_rules": [
            {**rule, "month_index": order.index(month)} for rule, month in rules if month in order
        ],
    }


async def _event(client, world, name, **extra) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == "event")
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name, **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_every_world_lists_an_active_default(client, world):
    cals = await _get_calendars(client, world["id"])
    assert len(cals) == 1
    cal = cals[0]
    assert cal["name"] == "Simple Reckoning"
    assert cal["is_active"] is True
    assert [e["abbreviation"] for e in cal["eras"]] == ["BE", "CE"]
    assert len(cal["months"]) == 12
    assert all(m["day_count"] == 31 for m in cal["months"])
    assert len(cal["weekdays"]) == 7
    assert cal["leap_rules"] == []


async def test_missing_calendar_self_heals_on_dated_operation(client, world, database_engine):
    """Regression: a Helm rolling upgrade runs the migrate Job (which seeds
    every existing world's default calendar) post-install/pre-upgrade — a
    v1.0-code pod can create a world AFTER that snapshot, leaving it with no
    calendar row at all. get_active_calendar used to raise RuntimeError in
    that case, permanently 500ing every dated endpoint for the world. Delete
    the calendar out from under a live world by direct SQL (simulating that
    gap) and confirm a dated read self-heals instead of failing."""
    async with database_engine.begin() as conn:
        await conn.execute(
            text("DELETE FROM calendars WHERE world_id = :w"),
            {"w": world["id"]},
        )

    resp = await client.get(f"/api/worlds/{world['id']}/timeline")
    assert resp.status_code == 200, resp.text

    cals = await _get_calendars(client, world["id"])
    assert len(cals) == 1
    assert cals[0]["name"] == "Simple Reckoning"
    assert cals[0]["is_active"] is True


async def test_create_bespoke_calendar(client, world):
    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=_tally_payload())
    assert resp.status_code == 201, resp.text
    created = resp.json()
    assert created["is_active"] is False  # extras activate explicitly
    assert [e["position"] for e in created["eras"]] == [0, 1, 2]
    assert created["months"][5]["is_intercalary"] is True
    assert created["leap_rules"] == [
        {"every_n_years": 5, "month_index": 5, "day_delta": 1},
        {"every_n_years": 25, "month_index": 5, "day_delta": -1},
    ]
    # active first in the listing
    assert [c["name"] for c in await _get_calendars(client, world["id"])] == [
        "Simple Reckoning",
        "Tally of the Weave",
    ]


async def test_create_validates_definition(client, world):
    bad = _tally_payload()
    bad["eras"][2]["counts_backward"] = True  # backward era not first
    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=bad)
    assert resp.status_code == 422
    assert "first era" in resp.json()["detail"]

    bad = _tally_payload()
    bad["leap_rules"][0]["month_index"] = 99
    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=bad)
    assert resp.status_code == 422
    assert "unknown month" in resp.json()["detail"]

    bad = _tally_payload()
    bad["eras"][1]["year_count"] = None  # interior era may not be open
    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=bad)
    assert resp.status_code == 422


async def test_extreme_leap_rule_is_rejected(client, world):
    """from_world_day corrects its closed-form estimate one year per
    iteration, so an enormous day_delta makes a single conversion take
    seconds — and activation runs one per dated side across every row, inside
    one write transaction."""
    payload = _tally_payload()
    payload["leap_rules"] = [
        {"every_n_years": 10_000_000, "month_index": 0, "day_delta": 10_000_000}
    ]
    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=payload)
    assert resp.status_code == 422, resp.text
    assert "leap" in resp.json()["detail"].lower()


async def test_stacked_leap_rules_are_rejected(client, world):
    """Each of these rules is individually far under the per-rule day_delta
    bound, but from_world_day's correction walk scales with the TOTAL drift
    all leap rules can stack together, not any single rule's day_delta —
    a per-rule-only bound would let this through and still stall."""
    payload = _tally_payload()
    payload["leap_rules"] = [
        {"every_n_years": 1_000_000, "month_index": 0, "day_delta": 500} for _ in range(5)
    ]  # 5 x 500 = 2500 total drift, base_year_length(tally) * 10 = 1860
    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=payload)
    assert resp.status_code == 422, resp.text
    assert "leap" in resp.json()["detail"].lower()


async def test_too_many_leap_rules_is_rejected(client, world):
    """Per-iteration cost of from_world_day's correction walk also scales
    with the NUMBER of leap rules (each iteration re-sums every rule's
    delta), so the count needs its own cap independent of total drift."""
    payload = _tally_payload()
    payload["leap_rules"] = [
        {"every_n_years": 1, "month_index": 0, "day_delta": 0} for _ in range(101)
    ]
    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=payload)
    assert resp.status_code == 422, resp.text
    assert resp.json()["detail"][0]["loc"] == ["body", "leap_rules"]


async def test_anchor_day_offset_beyond_js_safe_integers_is_rejected(client, world):
    """The TS engine twin consumes this as a JS number; past 2^53 JSON.parse
    rounds it and the two engines disagree by a day."""
    payload = _tally_payload()
    payload["anchor_day_offset"] = 9_007_199_254_740_993

    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=payload)
    assert resp.status_code == 422, resp.text


async def test_roles_and_membership(client, bob, world, grant_role):
    bob_client, bob_user = bob
    # non-member: 404 (world existence is private)
    resp = await bob_client.get(f"/api/worlds/{world['id']}/calendars")
    assert resp.status_code == 404
    # editor: may read, may not manage calendars (owner-only) -> 403
    await grant_role(world["id"], bob_user["id"], "editor")
    resp = await bob_client.get(f"/api/worlds/{world['id']}/calendars")
    assert resp.status_code == 200
    resp = await bob_client.post(f"/api/worlds/{world['id']}/calendars", json=_tally_payload())
    assert resp.status_code == 403


async def test_patch_wholesale_diff_keeps_era_ids(client, world, active_eras):
    eras = await active_eras(world["id"])
    await _event(
        client,
        world,
        "Coronation",
        start_era_id=eras["CE"],
        start_year=521,
        start_month=12,
        start_day=31,
    )
    active = (await _get_calendars(client, world["id"]))[0]
    payload = _as_payload(active)
    payload["name"] = "Imperial Reckoning"
    payload["eras"][1]["name"] = "Imperial Era"
    payload["months"][0]["name"] = "Frostmoon"
    resp = await client.patch(f"/api/worlds/{world['id']}/calendars/{active['id']}", json=payload)
    assert resp.status_code == 200, resp.text
    updated = resp.json()
    assert updated["name"] == "Imperial Reckoning"
    assert updated["months"][0]["name"] == "Frostmoon"
    # the referenced era ROW survived the wholesale replace (diff, not
    # delete-and-recreate — RESTRICT would have fired otherwise)
    assert updated["eras"][1]["id"] == eras["CE"]
    assert updated["eras"][1]["name"] == "Imperial Era"


async def test_patch_response_orders_eras_by_position(client, world):
    """Regression: both engines index eras/months by ARRAY POSITION, but
    replace_definition() diffs eras in place — a kept era's Python-list slot
    doesn't track its `.position` column, and a newly-inserted era is always
    appended. Inserting an era ahead of a kept one (position 0) used to come
    back LAST in the response; a consumer feeding that straight into an
    engine would silently compute wrong dates."""
    active = (await _get_calendars(client, world["id"]))[0]
    payload = _as_payload(active)
    kept = payload["eras"][1]  # CE: open forward era, must stay last
    payload["eras"] = [
        {
            "id": None,
            "name": "Interregnum",
            "abbreviation": "IR",
            "year_count": 50,
            "counts_backward": False,
        },
        kept,
    ]
    resp = await client.patch(f"/api/worlds/{world['id']}/calendars/{active['id']}", json=payload)
    assert resp.status_code == 200, resp.text
    updated = resp.json()
    assert updated["eras"][0]["name"] == "Interregnum"
    assert updated["eras"][0]["position"] == 0
    assert updated["eras"][1]["id"] == kept["id"]
    assert updated["eras"][1]["position"] == 1


async def test_patch_breaking_edits_409_with_count(client, world, active_eras):
    eras = await active_eras(world["id"])
    await _event(
        client,
        world,
        "Coronation",
        start_era_id=eras["CE"],
        start_year=521,
        start_month=12,
        start_day=31,
    )
    await _event(  # year-only, in the backward era
        client,
        world,
        "The Sundering",
        start_era_id=eras["BE"],
        start_year=3,
    )
    active = (await _get_calendars(client, world["id"]))[0]
    url = f"/api/worlds/{world['id']}/calendars/{active['id']}"

    # shrinking a used month below a stored day (only the CE date breaks)
    payload = _as_payload(active)
    payload["months"][11]["day_count"] = 30
    resp = await client.patch(url, json=payload)
    assert resp.status_code == 409
    assert resp.json()["detail"] == "1 stored date would become invalid — fix it first"

    # deleting a REFERENCED era (BE; the definition stays valid — a lone
    # forward era — so this reaches the breaking check, not definition 422)
    payload = _as_payload(active)
    del payload["eras"][0]
    resp = await client.patch(url, json=payload)
    assert resp.status_code == 409
    assert resp.json()["detail"] == "1 stored date would become invalid — fix it first"

    # deleting the CE era instead leaves only a backward era — that is a
    # definition error and 422s before any counting
    payload = _as_payload(active)
    del payload["eras"][1]
    resp = await client.patch(url, json=payload)
    assert resp.status_code == 422


@pytest.mark.parametrize(("part", "what"), [("eras", "era"), ("months", "month")])
async def test_an_id_names_one_part_of_the_calendar(client, world, part, what):
    """Otherwise it's refused, and not taken for a new one."""
    [active] = await _get_calendars(client, world["id"])
    other = await _calendar(client, world, _gregorian_payload())
    calendars = f"/api/worlds/{world['id']}/calendars"
    # A new calendar has no parts yet.
    resp = await client.post(calendars, json=_as_new(active) | {part: _as_payload(active)[part]})
    assert (resp.status_code, resp.json()["detail"]) == (422, f"unknown {what} id")
    for unknown in (str(uuid.uuid4()), other[part][0]["id"]):
        payload = _as_payload(active)
        payload[part][0]["id"] = unknown
        resp = await client.patch(f"{calendars}/{active['id']}", json=payload)
        assert (resp.status_code, resp.json()["detail"]) == (422, f"unknown {what} id")

    payload = _as_payload(active)
    payload[part].insert(1, {**payload[part][1], "name": "Twin"})
    if part == "eras":
        payload[part][1]["year_count"] = 5  # only the last can be open-ended
    resp = await client.patch(f"{calendars}/{active['id']}", json=payload)
    assert (resp.status_code, resp.json()["detail"]) == (422, f"repeated {what} id")
    assert active in await _get_calendars(client, world["id"])


async def test_delete_rules(client, world):
    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=_tally_payload())
    extra_id = resp.json()["id"]
    active_id = (await _get_calendars(client, world["id"]))[0]["id"]
    resp = await client.delete(f"/api/worlds/{world['id']}/calendars/{active_id}")
    assert resp.status_code == 409
    assert "active" in resp.json()["detail"]
    resp = await client.delete(f"/api/worlds/{world['id']}/calendars/{extra_id}")
    assert resp.status_code == 204
    assert len(await _get_calendars(client, world["id"])) == 1


async def test_activate_converts_all_dates(client, world, active_eras):
    """Simple Reckoning CE 2, Month 1, Day 1 is world-day 372 (uniform
    372-day years). In a 10-day single-month calendar that is Age 38, day 3
    (372 = 37 * 10 + 2). Partial dates keep their precision, and go by the
    middle of their period: for CE 1 that's world-day 185."""
    eras = await active_eras(world["id"])
    full = await _event(
        client,
        world,
        "Founding",
        start_era_id=eras["CE"],
        start_year=2,
        start_month=1,
        start_day=1,
    )
    year_only = await _event(
        client,
        world,
        "The Long Peace",
        start_era_id=eras["CE"],
        start_year=1,
    )
    target = {
        "name": "Decimal Turns",
        "description": "",
        "anchor_day_offset": 0,
        "epoch_weekday": 0,
        "eras": [
            {
                "name": "Age of Turns",
                "abbreviation": "AT",
                "year_count": None,
                "counts_backward": False,
            }
        ],
        "months": [{"name": "Turn", "day_count": 10, "is_intercalary": False}],
        "weekdays": [],
        "leap_rules": [],
    }
    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=target)
    target_id = resp.json()["id"]
    at_era_id = resp.json()["eras"][0]["id"]

    resp = await client.post(f"/api/worlds/{world['id']}/calendars/{target_id}/activate")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["calendar"]["is_active"] is True
    assert body["converted_dates"] == 2

    ent = (await client.get(f"/api/worlds/{world['id']}/entities/{full['id']}")).json()
    assert ent["start_era_id"] == at_era_id
    assert (ent["start_year"], ent["start_month"], ent["start_day"]) == (38, 1, 3)
    ent = (await client.get(f"/api/worlds/{world['id']}/entities/{year_only['id']}")).json()
    assert ent["start_era_id"] == at_era_id
    assert ent["start_year"] == 19  # 185 = 18 * 10 + 5; precision kept
    assert ent["start_month"] is None and ent["start_day"] is None

    # timeline order survives conversion
    names = [
        e["name"]
        for e in (await client.get(f"/api/worlds/{world['id']}/timeline")).json()["entities"]
    ]
    assert names == ["The Long Peace", "Founding"]

    # activating the already-active calendar is an idempotent no-op
    resp = await client.post(f"/api/worlds/{world['id']}/calendars/{target_id}/activate")
    assert resp.status_code == 200
    assert resp.json()["converted_dates"] == 0


async def test_leap_rules_stable_order_across_reload(client, world):
    """Regression: CalendarLeapRule has no position column and its
    relationship orders by (random) UUID id, so a fresh DB load — like
    list_calendars — can return rules in a different order than the create
    response, which serializes the in-memory (payload-order) object. Uses a
    Gregorian-style 4/100/400 leap rule set on the same month (matching
    every_n_years/day_delta pairs would make an accidental order-preserving
    id sort more likely to slip past this check). Repeats the create+GET
    cycle 5x with fresh calendar names so UUID-order luck is vanishingly
    unlikely to make every run pass by accident."""
    for i in range(5):
        payload = _tally_payload()
        payload["name"] = f"Gregorian Test {i}"
        payload["leap_rules"] = [
            {"every_n_years": 4, "month_index": 0, "day_delta": 1},
            {"every_n_years": 100, "month_index": 0, "day_delta": -1},
            {"every_n_years": 400, "month_index": 0, "day_delta": 1},
        ]
        resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=payload)
        assert resp.status_code == 201, resp.text
        created = resp.json()

        cals = await _get_calendars(client, world["id"])
        fetched = next(c for c in cals if c["id"] == created["id"])

        assert fetched["leap_rules"] == created["leap_rules"], (
            f"iteration {i}: GET returned {fetched['leap_rules']}, "
            f"create response was {created['leap_rules']}"
        )


async def test_activate_unrepresentable_409(client, world, active_eras):
    eras = await active_eras(world["id"])
    await _event(
        client,
        world,
        "Founding",
        start_era_id=eras["CE"],
        start_year=2,
    )  # world-day 372
    target = {
        "name": "Tiny Age",
        "description": "",
        "anchor_day_offset": 0,
        "epoch_weekday": 0,
        "eras": [
            {"name": "Tiny", "abbreviation": "T", "year_count": 1, "counts_backward": False}
        ],  # 10 representable days total
        "months": [{"name": "Only", "day_count": 10, "is_intercalary": False}],
        "weekdays": [],
        "leap_rules": [],
    }
    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=target)
    target_id = resp.json()["id"]
    resp = await client.post(f"/api/worlds/{world['id']}/calendars/{target_id}/activate")
    assert resp.status_code == 409
    assert resp.json()["detail"] == "1 stored date cannot be represented in this calendar"
    # nothing changed: Simple Reckoning is still active
    assert (await _get_calendars(client, world["id"]))[0]["name"] == "Simple Reckoning"


async def test_breaking_edit_count_includes_map_features(
    client, world, active_eras, database_engine
):
    """MapFeature carries era FKs with ON DELETE RESTRICT, so a guard that
    misses it would let a breaking edit through and surface the FK as a 500
    instead of a 409. Raw SQL, because the routes would want a real image."""
    map_id, feature_id = uuid.uuid4(), uuid.uuid4()
    eras = await active_eras(world["id"])
    async with database_engine.begin() as conn:
        owner_id = (
            await conn.execute(
                text("SELECT owner_id FROM worlds WHERE id = :w"), {"w": world["id"]}
            )
        ).scalar_one()
        await conn.execute(
            text(
                "INSERT INTO maps (id, world_id, uploader_id, name, sort_order, filename,"
                " content_type, size_bytes, width, height, object_key)"
                " VALUES (:i, :w, :u, 'Coast', 0, 'c.png', 'image/png', 10, 800, 600, 'k/cal')"
            ),
            {"i": map_id, "w": world["id"], "u": owner_id},
        )
        await conn.execute(
            text(
                "INSERT INTO map_features (id, map_id, kind, label, geometry, start_era_id,"
                " start_year, start_month, start_day)"
                " VALUES (:i, :m, 'pin', 'Coronation site', '{\"x\": 0.5, \"y\": 0.5}'::jsonb,"
                " :e, 521, 12, 31)"
            ),
            {"i": feature_id, "m": map_id, "e": eras["CE"]},
        )

    active = (await _get_calendars(client, world["id"]))[0]
    payload = _as_payload(active)
    payload["months"][11]["day_count"] = 30  # strands day 31
    resp = await client.patch(f"/api/worlds/{world['id']}/calendars/{active['id']}", json=payload)
    assert resp.status_code == 409
    assert resp.json()["detail"] == "1 stored date would become invalid — fix it first"


@pytest.mark.parametrize(
    ("part", "limit"), [("eras", 100), ("months", 400), ("weekdays", 100), ("leap_rules", 100)]
)
async def test_calendar_lists_have_a_limit(client, world, part, limit):
    def payload(length: int) -> dict:
        data = _tally_payload()
        if part == "eras":
            era = {"name": "Age", "abbreviation": "A", "year_count": 10}
            data[part] = [era] * (length - 1) + [{**era, "year_count": None}]
        else:
            # Only the first: a repeated shrinking leap rule would be refused.
            data[part] = data[part][:1] * length
        return data

    url = f"/api/worlds/{world['id']}/calendars"
    resp = await client.post(url, json=payload(limit))
    assert resp.status_code == 201, resp.text

    resp = await client.post(url, json=payload(limit + 1))
    assert resp.status_code == 422, resp.text
    assert [(e["type"], e["loc"]) for e in resp.json()["detail"]] == [("too_long", ["body", part])]


def _range(era_id: str | uuid.UUID, start: tuple, end: tuple) -> dict:
    """(year[, month[, day]]) of one era, as the eight columns."""
    sides = ((era_id, *date, None, None)[:4] for date in (start, end))
    return dict(zip(DATE_FIELDS, (part for side in sides for part in side), strict=True))


DATED = (Entity, EntityVersion, Relationship, MapFeature)


async def _store_on_everything(engine, world, ranges: list[dict]) -> None:
    """Each range on an entity, its version, a relationship and a map shape."""
    wid = uuid.UUID(world["id"])
    async with AsyncSession(engine) as db:
        entity_type, relationship_type = [
            await db.scalar(select(model.id).where(model.world_id == wid).limit(1))
            for model in (EntityType, RelationshipType)
        ]
        hub, *entities = [
            Entity(world_id=wid, entity_type_id=entity_type, name=f"E{i}", slug=f"e{i}", **dates)
            for i, dates in enumerate([{}, *ranges])
        ]
        world_map = WorldMap(
            **{"world_id": wid, "name": "Coast", "filename": "c.png", "content_type": "image/png"},
            **{"size_bytes": 10, "width": 800, "height": 600, "object_key": uuid.uuid4().hex},
        )
        db.add_all([hub, *entities, world_map])
        await db.flush()
        for entity, dates in zip(entities, ranges, strict=True):
            db.add(
                EntityVersion(
                    **{"entity_id": entity.id, "number": 1, "name": entity.name, "summary": ""},
                    **{"body": "", "dev_notes": "", "custom_fields": {}},
                    **dates,
                )
            )
            db.add(
                Relationship(
                    world_id=wid,
                    relationship_type_id=relationship_type,
                    source_entity_id=hub.id,
                    target_entity_id=entity.id,
                    **dates,
                )
            )
            place = {"kind": "pin", "label": entity.name, "geometry": {"x": 0.5, "y": 0.5}}
            db.add(MapFeature(map_id=world_map.id, **place, **dates))
        await db.commit()


async def _stored_dates(engine) -> dict[type, dict[tuple, tuple]]:
    """The dates of every row that has any, by model and primary key."""
    size = len(DATE_FIELDS)
    async with AsyncSession(engine) as db:
        return {
            model: {
                tuple(row[size:]): tuple(row[:size])
                for row in await db.execute(
                    select(
                        *(getattr(model, field) for field in DATE_FIELDS),
                        *inspect(model).primary_key,
                    ).where(model.start_year.is_not(None) | model.end_year.is_not(None))
                )
            }
            for model in DATED
        }


async def _calendar(client, world, payload) -> dict:
    resp = await client.post(f"/api/worlds/{world['id']}/calendars", json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()


def _activate(client, world, calendar):
    return client.post(f"/api/worlds/{world['id']}/calendars/{calendar['id']}/activate")


@pytest.mark.parametrize("other", ["gregorian", "half a year later"])
async def test_switching_there_and_back_leaves_every_date_alone(
    client, world, database_engine, active_eras, other
):
    era = (await active_eras(world["id"]))["CE"]
    dates = [
        date
        for year in range(2, 2000, 111)
        for date in ((year,), *((year, month) for month in range(1, 13)), (year, 12, 31))
    ]
    await _store_on_everything(database_engine, world, [_range(era, d, d) for d in dates])
    before = await _stored_dates(database_engine)
    assert {len(rows) for rows in before.values()} == {len(dates)}

    [simple] = await _get_calendars(client, world["id"])
    payload = _gregorian_payload()
    if other == "half a year later":
        payload = _as_new(simple) | {"name": "Academic", "anchor_day_offset": 186}
    other_calendar = await _calendar(client, world, payload)
    for calendar in (other_calendar, simple):
        resp = await _activate(client, world, calendar)
        assert resp.status_code == 200, resp.text
        assert resp.json()["converted_dates"] == 3 * 2 * len(dates)  # versions don't count
        if calendar is other_calendar:
            there = await _stored_dates(database_engine)
            assert all(not set(there[m].values()) & set(before[m].values()) for m in DATED)
    assert await _stored_dates(database_engine) == before


@pytest.mark.parametrize(
    ("start", "end", "new_start", "new_end"),
    [
        ((999, 12, 20), (1000,), (1018, 6, 15), (1018,)),
        ((1000, 5, 30), (1000, 6), (1018, 11, 27), (1018, 12)),
        # Here the day is already in 937, and the middle of the year in 936.
        ((919, 12, 31), (919,), (937, 1, 1), (937,)),
    ],
)
async def test_a_range_is_still_one_after_switching(
    client, world, database_engine, active_eras, start, end, new_start, new_end
):
    era = (await active_eras(world["id"]))["CE"]
    await _store_on_everything(database_engine, world, [_range(era, start, end)])
    gregorian = await _calendar(client, world, _gregorian_payload())
    resp = await _activate(client, world, gregorian)
    assert resp.status_code == 200, resp.text

    expected = _range(uuid.UUID(gregorian["eras"][1]["id"]), new_start, new_end)
    stored = await _stored_dates(database_engine)
    for model in DATED:
        assert list(stored[model].values()) == [tuple(expected.values())], model
    [(entity_id,)] = stored[Entity]
    # All of it can be saved again.
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{entity_id}",
        json={"body": "More.", "start_year": new_start[0]},
    )
    assert resp.status_code == 200, resp.text


async def test_an_edit_that_inverts_a_range_is_refused(client, world, database_engine, active_eras):
    """Each side on its own would still be a date of the calendar."""
    era = (await active_eras(world["id"]))["BE"]
    event = await _event(client, world, "The Long Night", **_range(era, (100,), (50,)))
    await _event(client, world, "The Long Day", **_range(era, (50,), (40,)))
    [active] = await _get_calendars(client, world["id"])
    url = f"/api/worlds/{world['id']}/calendars/{active['id']}"
    counting_up = _as_payload(active)
    counting_up["eras"][0].update(counts_backward=False, year_count=200)
    resp = await client.patch(url, json=counting_up)
    assert resp.status_code == 409, resp.text
    assert resp.json()["detail"] == (
        "In this calendar, 2 date ranges would end before they start — change them first"
    )

    # Sides that aren't dates anymore come first, and are counted by themselves.
    counting_up["eras"][0].update(year_count=60)
    resp = await client.patch(url, json=counting_up)
    assert resp.json()["detail"] == "1 stored date would become invalid — fix it first"

    # Nothing is lost by an edit if the range was inverted before it.
    async with database_engine.begin() as conn:
        await conn.execute(
            text("UPDATE entities SET end_year = 150 WHERE id = :id"), {"id": event["id"]}
        )
    renamed = {**_as_payload(active), "name": "Old Reckoning"}
    resp = await client.patch(url, json=renamed)
    assert resp.status_code == 200, resp.text
    gregorian = await _calendar(client, world, _gregorian_payload())
    resp = await _activate(client, world, gregorian)
    assert (resp.status_code, resp.json()["converted_dates"]) == (200, 4), resp.text


async def _active_gregorian(client, world) -> dict:
    gregorian = await _calendar(client, world, _gregorian_payload())
    resp = await _activate(client, world, gregorian)
    assert resp.status_code == 200, resp.text
    return resp.json()["calendar"]


def _in_words(stored: dict[type, dict[tuple, tuple]], calendar: dict) -> dict:
    """_stored_dates, with the names of the months instead of their numbers."""
    names = {None: None} | {m["position"] + 1: m["name"] for m in calendar["months"]}
    return {
        model: {
            key: (*row[:2], names[row[2]], *row[3:6], names[row[6]], row[7])
            for key, row in rows.items()
        }
        for model, rows in stored.items()
    }


async def _last_edits(engine) -> dict[type, set]:
    """When each thing was last edited, and which versions there are."""
    async with AsyncSession(engine) as db:
        return {
            model: {
                tuple(row)
                for row in await db.execute(
                    select(
                        *inspect(model).primary_key,
                        model.created_at if model is EntityVersion else model.updated_at,
                    )
                )
            }
            for model in DATED
        }


FESTIVAL = {"name": "Midsummer", "day_count": 3, "is_intercalary": True}


@pytest.mark.parametrize(
    ("edit", "august"),
    [
        (lambda months: [*months[:7], FESTIVAL, *months[7:]], 9),
        (lambda months: [*months[:7], months[8], months[7], *months[9:]], 9),
        (lambda months: months[1:], 7),
        (lambda months: [*months[:0:-1], FESTIVAL], 5),
    ],
    ids=["insert one before August", "swap it with September", "remove January", "all of it"],
)
async def test_dates_stay_in_their_month(client, world, database_engine, edit, august):
    calendar = await _active_gregorian(client, world)
    era = calendar["eras"][1]["id"]
    dates = [(10,), (10, 8), (10, 8, 20), (10, 8, 31), (12, 2, 29), (12, 9), (12, 12, 31)]
    ranges = [_range(era, d, d) for d in dates]
    ranges += [_range(era, (10, 8, 20), (11, 9, 5)), _range(era, (10, 9, 30), (11, 8))]
    ranges += [
        {**_range(era, (10, 8, 20), (None,)), "end_era_id": None},
        {**_range(era, (None,), (10, 8, 20)), "start_era_id": None},
    ]
    await _store_on_everything(database_engine, world, ranges)
    before, edits = [await f(database_engine) for f in (_stored_dates, _last_edits)]
    assert {len(rows) for rows in before.values()} == {len(ranges)}

    payload = _with_months(calendar, edit(_as_payload(calendar)["months"]))
    url = f"/api/worlds/{world['id']}/calendars/{calendar['id']}"
    resp = await client.patch(url, json=payload)
    assert resp.status_code == 200, resp.text
    edited = resp.json()
    assert edited in await _get_calendars(client, world["id"])
    kept = {m["id"]: m["name"] for m in calendar["months"]}
    for position, (month, sent) in enumerate(zip(edited["months"], payload["months"], strict=True)):
        assert (month["position"], month["name"]) == (position, sent["name"])
        assert month["id"] == sent.get("id", month["id"])
        assert ("id" in sent) == (month["id"] in kept)
    assert {edited["months"][r["month_index"]]["name"] for r in edited["leap_rules"]} == {
        "February"
    }
    assert edited["months"][august - 1]["name"] == "August"

    after = await _stored_dates(database_engine)
    for model in DATED:
        assert _in_words(after, edited)[model] == _in_words(before, calendar)[model], model
        assert (10, august, 20) in {row[1:4] for row in after[model].values()}
    # It isn't the people who wrote these that changed them.
    assert await _last_edits(database_engine) == edits


async def test_a_month_that_dates_use_cannot_go(client, world, database_engine):
    calendar = await _active_gregorian(client, world)
    era = calendar["eras"][1]["id"]
    await _store_on_everything(
        database_engine,
        world,
        [
            _range(era, (10, 8, 20), (11, 8)),
            _range(era, (10, 8, 1), (10, 9, 30)),
            _range(era, (10,), (11, 7)),
        ],
    )
    before = await _stored_dates(database_engine)
    months = _as_payload(calendar)["months"]
    url = f"/api/worlds/{world['id']}/calendars/{calendar['id']}"
    without_august = [*months[:7], *months[8:]]
    for august in ([], [{**months[7], "id": None}]):  # gone, or a new one in its place
        payload = _with_months(calendar, [*months[:7], *august, *months[8:]])
        resp = await client.patch(url, json=payload)
        # On an entity, a relationship and a map shape. Versions don't count.
        assert resp.status_code == 409, resp.text
        assert resp.json()["detail"] == "9 stored dates would become invalid — fix them first"
    assert await _stored_dates(database_engine) == before
    assert calendar in await _get_calendars(client, world["id"])

    # Once only old versions have it, they keep the year.
    async with database_engine.begin() as conn:
        for table in ("entities", "relationships", "map_features"):
            await conn.execute(text(f"UPDATE {table} SET start_month = 7 WHERE start_month = 8"))
            await conn.execute(text(f"UPDATE {table} SET end_month = 7 WHERE end_month = 8"))
    resp = await client.patch(url, json=_with_months(calendar, without_august))
    assert resp.status_code == 200, resp.text
    after = await _stored_dates(database_engine)
    assert {row[1:4] + row[5:] for row in after[EntityVersion].values()} == {
        (10, None, None, 11, None, None),
        (10, None, None, 10, 8, 30),
        (10, None, None, 11, 7, None),
    }
    assert {row[1:4] + row[5:] for row in after[Entity].values()} == {
        (10, 7, 20, 11, 7, None),
        (10, 7, 1, 10, 8, 30),
        (10, None, None, 11, 7, None),
    }


async def test_dates_are_judged_in_their_new_month(client, world):
    """With their old numbers, they'd be fine after both of these edits."""
    calendar = await _active_gregorian(client, world)
    era = calendar["eras"][1]["id"]
    await _event(client, world, "Harvest", **_range(era, (10, 8, 20), (10, 9, 5)))
    months = _as_payload(calendar)["months"]
    url = f"/api/worlds/{world['id']}/calendars/{calendar['id']}"

    long_month = {"name": "Highsummer", "day_count": 40, "is_intercalary": False}
    shorter = [*months[:7], long_month, {**months[7], "day_count": 19}, *months[8:]]
    swapped = [*months[:7], months[8], months[7], *months[9:]]
    for edited, answer in (
        (shorter, "1 stored date would become invalid — fix it first"),
        (
            swapped,
            "In this calendar, 1 date range would end before it starts — change it first",
        ),
    ):
        resp = await client.patch(url, json=_with_months(calendar, edited))
        assert (resp.status_code, resp.json()["detail"]) == (409, answer)


async def test_only_dates_of_the_edited_calendar_change(
    client, world, database_engine, active_eras
):
    """Also if it isn't the active one: old versions can still have dates in it
    that couldn't be converted. Those whose era is gone are in no calendar."""
    eras = await active_eras(world["id"])
    gregorian = await _calendar(client, world, _gregorian_payload())
    [simple] = [c for c in await _get_calendars(client, world["id"]) if c["is_active"]]
    await _store_on_everything(
        database_engine,
        world,
        [_range(eras["CE"], (10, 8, 20), (11, 8)) for _ in range(3)],
    )
    async with database_engine.begin() as conn:
        for name, era in (("E1", gregorian["eras"][1]["id"]), ("E2", None)):
            await conn.execute(
                text("UPDATE entity_versions SET start_era_id = :era WHERE name = :name"),
                {"era": era, "name": name},
            )
    expected = await _stored_dates(database_engine)
    for calendar in (gregorian, simple):
        payload = _with_months(calendar, [FESTIVAL, *_as_payload(calendar)["months"]])
        resp = await client.patch(
            f"/api/worlds/{world['id']}/calendars/{calendar['id']}", json=payload
        )
        assert resp.status_code == 200, resp.text
        assert [m["id"] for m in resp.json()["months"]][1:] == [m["id"] for m in calendar["months"]]
        edited = {uuid.UUID(era["id"]) for era in calendar["eras"]}
        for rows in expected.values():
            for key, (start, year, month, day, end, end_year, end_month, end_day) in rows.items():
                start_month = month + 1 if start in edited else month
                end_month = end_month + 1 if end in edited else end_month
                rows[key] = (start, year, start_month, day, end, end_year, end_month, end_day)
        assert await _stored_dates(database_engine) == expected, calendar["name"]
    starts = {row[:3] for row in expected[EntityVersion].values()}
    assert {month for _, _, month in starts} == {8, 9} and len(starts) == 3


async def test_an_old_version_stays_in_its_month_while_its_calendar_is_inactive(
    client, world, active_eras
):
    """It has a date from before the other calendar begins, so that one stays as
    it is when switching there."""
    eras = await active_eras(world["id"])
    event = await _event(client, world, "The Sundering", **_range(eras["BE"], (5, 7), (5, 8, 20)))
    url = f"/api/worlds/{world['id']}/entities/{event['id']}"
    resp = await client.patch(url, json=_range(eras["CE"], (5, 7), (5, 8, 20)))
    assert resp.status_code == 200, resp.text
    [simple] = await _get_calendars(client, world["id"])
    gregorian = _gregorian_payload()
    gregorian["eras"] = gregorian["eras"][1:]
    resp = await _activate(client, world, await _calendar(client, world, gregorian))
    assert resp.status_code == 200, resp.text

    resp = await client.patch(
        f"/api/worlds/{world['id']}/calendars/{simple['id']}",
        json=_with_months(simple, [FESTIVAL, *_as_payload(simple)["months"]]),
    )
    assert resp.status_code == 200, resp.text
    resp = await _activate(client, world, simple)
    assert resp.status_code == 200, resp.text
    names = {m["position"] + 1: m["name"] for m in resp.json()["calendar"]["months"]}
    version = (await client.get(f"{url}/versions/1")).json()
    assert (version["start_era_id"], version["end_era_id"]) == (eras["BE"], eras["BE"])
    months = [names[version[f"{side}_month"]] for side in ("start", "end")]
    assert months == ["Month 7", "Month 8"]


async def test_switching_is_not_an_edit_of_what_has_dates(
    client, world, database_engine, active_eras
):
    """Or it would all be at the top of what was edited last."""
    era = (await active_eras(world["id"]))["CE"]
    ranges = [_range(era, (10, 8, 20), (11, 8)), _range(era, (12,), (12,))]
    await _store_on_everything(database_engine, world, ranges)
    before = await _last_edits(database_engine)
    [simple] = await _get_calendars(client, world["id"])
    gregorian = await _calendar(client, world, _gregorian_payload())
    for calendar in (gregorian, simple):
        resp = await _activate(client, world, calendar)
        assert (resp.status_code, resp.json()["converted_dates"]) == (200, 12), resp.text
        assert await _last_edits(database_engine) == before


@pytest.mark.parametrize("left", [("start",), ("end",), ("start", "end")], ids="-".join)
async def test_dates_left_in_an_inactive_calendar_are_repaired_by_switching_back(
    client, world, database_engine, active_eras, left
):
    """They don't stand in the way of edits either, as the dates of the active
    calendar do."""
    era = (await active_eras(world["id"]))["CE"]
    stored = _range(era, (1000, 6), (1001,))
    await _store_on_everything(database_engine, world, [stored])
    before = await _stored_dates(database_engine)
    [simple] = await _get_calendars(client, world["id"])
    gregorian = await _active_gregorian(client, world)
    fields = [field for field in DATE_FIELDS if field.startswith(left)]
    async with database_engine.begin() as conn:
        for table in ("entities", "relationships", "map_features"):
            changes = ", ".join(f"{field} = :{field}" for field in fields)
            await conn.execute(
                text(f"UPDATE {table} SET {changes} WHERE start_year IS NOT NULL"),
                {field: stored[field] for field in fields},
            )

    calendars = f"/api/worlds/{world['id']}/calendars"
    renamed = _as_payload(gregorian) | {"name": "Civil"}
    resp = await client.patch(f"{calendars}/{gregorian['id']}", json=renamed)
    assert resp.status_code == 200, resp.text
    if len(left) == 1:
        renamed["eras"][1]["year_count"] = 500  # both are after 1000
        resp = await client.patch(f"{calendars}/{gregorian['id']}", json=renamed)
        assert resp.status_code == 409, resp.text
        assert resp.json()["detail"] == "3 stored dates would become invalid — fix them first"

    resp = await client.delete(f"{calendars}/{simple['id']}")
    assert (resp.status_code, resp.json()["detail"]) == (409, "Dates still use this calendar")
    resp = await _activate(client, world, await _calendar(client, world, _tally_payload()))
    assert resp.status_code == 409, resp.text
    count = 3 * len(left)
    assert resp.json()["detail"] == f"{count} stored dates cannot be represented in this calendar"

    resp = await _activate(client, world, simple)
    assert resp.status_code == 200, resp.text
    assert resp.json()["converted_dates"] == 3 * 2 - count
    assert await _stored_dates(database_engine) == before


async def test_a_year_too_large_to_store_is_not_representable(client, world, active_eras):
    era = (await active_eras(world["id"]))["CE"]
    await _event(client, world, "The Far End", start_era_id=era, start_year=20_000_000)
    one_day_years = {
        **_gregorian_payload(),
        "months": [{"name": "Day", "day_count": 1, "is_intercalary": False}],
        "leap_rules": [],
    }
    resp = await _activate(client, world, await _calendar(client, world, one_day_years))
    assert resp.status_code == 409, resp.text
    assert resp.json()["detail"] == "1 stored date cannot be represented in this calendar"


# --- at the same time ------------------------------------------------------


async def _dated_things(client, engine, world, number: int) -> list[tuple[str, dict]]:
    """For an entity, a relationship and a map shape without dates: where to
    create one, and what to send. Another `number` gives others."""
    base = f"/api/worlds/{world['id']}"
    types = (await client.get(f"{base}/entities/types")).json()
    kinds = (await client.get(f"{base}/relationships/types")).json()
    async with AsyncSession(engine) as db:
        map_id = uuid.uuid4()
        db.add(
            WorldMap(
                **{"id": map_id, "world_id": uuid.UUID(world["id"]), "name": f"Map {number}"},
                **{"filename": "c.png", "content_type": "image/png", "size_bytes": 10},
                **{"width": 800, "height": 600, "object_key": map_id.hex},
            )
        )
        await db.commit()
    source, target = [await _event(client, world, f"{name} {number}") for name in ("Cause", "End")]
    return [
        (f"{base}/entities", {"entity_type_id": types[0]["id"], "name": f"Siege {number}"}),
        (
            f"{base}/relationships",
            {
                "relationship_type_id": kinds[0]["id"],
                "source_entity_id": source["id"],
                "target_entity_id": target["id"],
            },
        ),
        (
            f"{base}/maps/{map_id}/features",
            {"kind": "pin", "label": "Camp", "geometry": {"x": 0.5, "y": 0.5}},
        ),
    ]


async def _created(client, url: str, payload: dict) -> str:
    """Where the new one is."""
    resp = await client.post(url, json=payload)
    assert resp.status_code == 201, resp.text
    return f"{url}/{resp.json()['id']}"


async def _eras_in_use(engine) -> set[str]:
    return {
        str(era)
        for rows in (await _stored_dates(engine)).values()
        for (start_era, _, _, _, end_era, *_) in rows.values()
        for era in (start_era, end_era)
        if era is not None
    }


HOLD_ENTITY = "SELECT 1 FROM entities WHERE id = :id FOR UPDATE"


async def test_dates_saved_during_a_switch_wait_for_the_new_calendar(
    client, world, database_engine, active_eras
):
    """Or they'd be checked against the old one, and stay in it. What's stored
    already, here an end, is read after the wait too."""
    era = (await active_eras(world["id"]))["CE"]
    gregorian = await _calendar(client, world, _gregorian_payload())
    old = {"start_era_id": era, "start_year": 5}
    new = {"start_era_id": gregorian["eras"][1]["id"], "start_year": 5}
    founding = await _event(client, world, "Founding", **old)
    things = [await _dated_things(client, database_engine, world, n) for n in range(4)]
    ending = {"end_era_id": era, "end_year": 9}
    stored = [
        [await _created(client, url, payload | ending) for url, payload in several]
        for several in things[2:]
    ]

    async with rows_held(database_engine, HOLD_ENTITY, id=founding["id"]) as until_waiting:
        switch = asyncio.create_task(_activate(client, world, gregorian))
        await until_waiting(1)
        refused = [
            *(client.post(url, json=payload | old) for url, payload in things[0]),
            *(client.patch(url, json=old) for url in stored[0]),
        ]
        saved = [
            *(client.post(url, json=payload | new) for url, payload in things[1]),
            *(client.patch(url, json=new) for url in stored[1]),
        ]
        saves = [asyncio.create_task(save) for save in (*refused, *saved)]
        await until_waiting(1 + len(saves))

    assert (await switch).status_code == 200
    answers = await asyncio.gather(*saves)
    message = "The world's calendar has changed — choose the start date again"
    for resp in answers[: len(refused)]:
        assert (resp.status_code, resp.json()["detail"]) == (422, message)
    assert [resp.status_code for resp in answers[len(refused) :]] == [201] * 3 + [200] * 3
    assert await _eras_in_use(database_engine) == {new["start_era_id"]}


async def test_a_copy_made_during_a_switch_has_the_new_dates(
    client, world, database_engine, active_eras
):
    era = (await active_eras(world["id"]))["CE"]
    gregorian = await _calendar(client, world, _gregorian_payload())
    founding = await _event(client, world, "Founding", start_era_id=era, start_year=1000)
    url = f"/api/worlds/{world['id']}/entities/{founding['id']}"
    async with rows_held(database_engine, HOLD_ENTITY, id=founding["id"]) as until_waiting:
        switch = asyncio.create_task(_activate(client, world, gregorian))
        await until_waiting(1)
        copy = asyncio.create_task(client.post(f"{url}/duplicate"))
        await until_waiting(2)
    assert (await switch).status_code == 200
    resp = await copy
    assert resp.status_code == 201, resp.text
    assert resp.json()["start_year"] == 1018
    assert await _eras_in_use(database_engine) == {gregorian["eras"][1]["id"]}


async def test_saves_without_dates_go_on_during_a_switch(
    client, world, database_engine, active_eras
):
    """Except for a new entity or a new name, which wait their turn (lock_world)."""
    era = (await active_eras(world["id"]))["CE"]
    founding = await _event(client, world, "Founding", start_era_id=era, start_year=5)
    plain = await _event(client, world, "Legend")
    entities = f"/api/worlds/{world['id']}/entities"
    things = [await _dated_things(client, database_engine, world, n) for n in range(2)]
    shapes = [await _created(client, url, payload) for url, payload in things[0][1:]]
    gregorian = await _calendar(client, world, _gregorian_payload())
    async with rows_held(database_engine, HOLD_ENTITY, id=founding["id"]) as until_waiting:
        switch = asyncio.create_task(_activate(client, world, gregorian))
        await until_waiting(1)
        tags = {"operation": "add_tags", "entity_ids": [plain["id"]], "tags": ["old"]}
        saves = [
            client.patch(f"{entities}/{plain['id']}", json={"body": "Long ago."}),
            client.post(f"{entities}/batch", json=tags),
            client.patch(shapes[0], json={"note": "So they say."}),
            client.patch(shapes[1], json={"label": "Old camp"}),
            *(client.post(url, json=payload) for url, payload in things[1][1:]),
        ]
        async with asyncio.timeout(5):
            answers = await asyncio.gather(*saves)
        assert not switch.done()
    assert {resp.status_code for resp in answers} == {200, 201}
    assert (await switch).status_code == 200


async def test_a_text_saved_during_a_switch_keeps_the_new_dates(
    client, world, database_engine, active_eras
):
    """In the entity, and in the version that's kept of it."""
    era = (await active_eras(world["id"]))["CE"]
    gregorian = await _calendar(client, world, _gregorian_payload())
    founding = await _event(client, world, "Founding", start_era_id=era, start_year=1000)
    url = f"/api/worlds/{world['id']}/entities/{founding['id']}"
    async with rows_held(database_engine, HOLD_ENTITY, id=founding["id"]) as until_waiting:
        requests = []
        for request in (_activate(client, world, gregorian), client.patch(url, json={"body": "!"})):
            requests.append(asyncio.create_task(request))
            await until_waiting(len(requests))
    assert [(await request).status_code for request in requests] == [200, 200]
    entity, version = [(await client.get(path)).json() for path in (url, f"{url}/versions/2")]
    for saved in (entity, version):
        assert (saved["body"], saved["start_year"]) == ("!", 1018)
        assert saved["start_era_id"] == gregorian["eras"][1]["id"]


async def test_a_switch_also_converts_the_version_of_a_save_it_waited_for(
    client, world, database_engine, active_eras
):
    era = (await active_eras(world["id"]))["CE"]
    gregorian = await _calendar(client, world, _gregorian_payload())
    founding = await _event(
        client, world, "Founding", body="By [[Nobody]].", start_era_id=era, start_year=1000
    )
    url = f"/api/worlds/{world['id']}/entities/{founding['id']}"
    # Stops the save when it already has the entity, but not yet the version.
    held = "SELECT 1 FROM entity_mentions WHERE source_entity_id = :id FOR UPDATE"
    async with rows_held(database_engine, held, id=founding["id"]) as until_waiting:
        save = asyncio.create_task(client.patch(url, json={"body": "By nobody."}))
        await until_waiting(1)
        switch = asyncio.create_task(_activate(client, world, gregorian))
        await until_waiting(2)
    assert [(await request).status_code for request in (save, switch)] == [200, 200]
    version = (await client.get(f"{url}/versions/2")).json()
    assert (version["body"], version["start_year"]) == ("By nobody.", 1018)
    assert await _eras_in_use(database_engine) == {gregorian["eras"][1]["id"]}


async def test_a_text_saved_during_an_edit_of_the_months_has_the_new_ones(
    client, world, database_engine
):
    """In the entity and in the version that's kept of it, whoever is first.
    The edit changes the eras too, which a version refers to: it has to wait
    for the entity before that."""
    calendar = await _active_gregorian(client, world)
    era = calendar["eras"][1]["id"]
    founding = await _event(
        client, world, "Founding", body="By [[Nobody]].", **_range(era, (10, 8, 20), (11, 9))
    )
    url = f"/api/worlds/{world['id']}/entities/{founding['id']}"
    edits = f"/api/worlds/{world['id']}/calendars/{calendar['id']}"
    # Stops the save when it already has the entity, but not yet the version.
    held = "SELECT 1 FROM entity_mentions WHERE source_entity_id = :id FOR UPDATE"
    for number, (hold, first) in enumerate([(held, "text"), (HOLD_ENTITY, "months")], start=2):
        months = [FESTIVAL, *_as_payload(calendar)["months"]]
        body = "By nobody." if first == "text" else "By somebody."
        requests = {
            "text": client.patch(url, json={"body": body}),
            "months": client.patch(edits, json=_with_months(calendar, months)),
        }
        sent = []
        async with rows_held(database_engine, hold, id=founding["id"]) as until_waiting:
            for name in (first, *(requests.keys() - {first})):
                sent.append(asyncio.create_task(requests[name]))
                await until_waiting(len(sent))
        answers = await asyncio.gather(*sent)
        assert [resp.status_code for resp in answers] == [200, 200]
        calendar = next(c for c in await _get_calendars(client, world["id"]) if c["is_active"])
        assert calendar["months"][6 + number]["name"] == "August"
        for path in (url, f"{url}/versions/1", f"{url}/versions/{number}"):
            saved = (await client.get(path)).json()
            assert (saved["start_month"], saved["end_month"]) == (7 + number, 8 + number)
        assert saved["body"] == body


async def test_edits_of_the_months_and_batches_take_entities_in_the_same_order(
    client, world, database_engine, active_eras
):
    """That of their ids, and not the one they were stored in. Otherwise each
    could hold what the other one still needs."""
    era = (await active_eras(world["id"]))["CE"]
    async with AsyncSession(database_engine) as db:
        wid = uuid.UUID(world["id"])
        type_id = await db.scalar(select(EntityType.id).where(EntityType.world_id == wid).limit(1))
        ids = [uuid.UUID(int=number) for number in (3, 2, 1)]
        for number, entity_id in enumerate(ids):
            dates = _range(uuid.UUID(era), (5, 8), (5, 9))
            names = {"name": f"E{number}", "slug": f"e{number}"}
            db.add(Entity(id=entity_id, world_id=wid, entity_type_id=type_id, **names, **dates))
            await db.flush()
        await db.commit()
    [calendar] = await _get_calendars(client, world["id"])
    payload = _with_months(calendar, [FESTIVAL, *_as_payload(calendar)["months"]])
    tags = {"operation": "add_tags", "entity_ids": [str(i) for i in ids], "tags": ["old"]}
    base = f"/api/worlds/{world['id']}"
    async with rows_held(database_engine, HOLD_ENTITY, id=ids[1]) as until_waiting:
        sent = []
        for request in (
            client.patch(f"{base}/calendars/{calendar['id']}", json=payload),
            client.post(f"{base}/entities/batch", json=tags),
        ):
            sent.append(asyncio.create_task(request))
            await until_waiting(len(sent))
    assert [(await request).status_code for request in sent] == [200, 200]
    months = {row[2] for row in (await _stored_dates(database_engine))[Entity].values()}
    assert months == {9}


@pytest.mark.parametrize(
    ("what", "change"),
    [("map group", "switch"), ("map group", "months"), ("entity type", "switch")],
)
async def test_deleting_what_many_dated_things_have_and_changing_calendars_take_turns(
    client, world, database_engine, active_eras, what, change
):
    """Deleting a hidden group changes its map shapes, and deleting a type the
    old versions that had it, in the order they were stored in. Changes to
    calendars go by their ids. Both lock the world first, so one waits for the
    other."""
    wid, era = uuid.UUID(world["id"]), (await active_eras(world["id"]))["CE"]
    dates = _range(uuid.UUID(era), (5, 8), (5, 9))
    base = f"/api/worlds/{world['id']}"
    if what == "map group":
        group = {"name": "Camps", "color": "#aabbcc", "hidden_from_public": True}
        doomed = await _created(client, f"{base}/map-groups", group)
    else:
        doomed = await _created(client, f"{base}/entities/types", {"name": "Camp"})
    doomed_id = uuid.UUID(doomed.rsplit("/", 1)[1])
    ids = [uuid.UUID(int=number) for number in (3, 2, 1)]
    async with AsyncSession(database_engine) as db:
        type_id = await db.scalar(
            select(EntityType.id).where(EntityType.world_id == wid, EntityType.is_builtin).limit(1)
        )
        world_map = WorldMap(
            **{"world_id": wid, "name": "Coast", "filename": "c.png", "content_type": "image/png"},
            **{"size_bytes": 10, "width": 800, "height": 600, "object_key": uuid.uuid4().hex},
        )
        db.add(world_map)
        await db.flush()
        for row_id in ids:
            if what == "map group":
                place = {"kind": "pin", "label": "Camp", "geometry": {"x": 0.5, "y": 0.5}}
                row = MapFeature(
                    id=row_id, map_id=world_map.id, group_id=doomed_id, **place, **dates
                )
            else:
                name = {"name": "Camp", "slug": row_id.hex}
                db.add(Entity(id=row_id, world_id=wid, entity_type_id=type_id, **name))
                await db.flush()
                row = EntityVersion(
                    **{"entity_id": row_id, "number": 1, "name": "Camp", "summary": ""},
                    **{"body": "", "dev_notes": "", "custom_fields": {}},
                    entity_type_id=doomed_id,
                    **dates,
                )
            db.add(row)
            await db.flush()
        await db.commit()

    [simple] = await _get_calendars(client, world["id"])
    gregorian = await _calendar(client, world, _gregorian_payload())
    if change == "switch":
        changing = _activate(client, world, gregorian)
    else:
        payload = _with_months(simple, [FESTIVAL, *_as_payload(simple)["months"]])
        changing = client.patch(f"{base}/calendars/{simple['id']}", json=payload)
    held = (
        "SELECT 1 FROM map_features WHERE id = :id FOR UPDATE"
        if what == "map group"
        else "SELECT 1 FROM entity_versions WHERE entity_id = :id FOR UPDATE"
    )
    async with rows_held(database_engine, held, id=ids[1]) as until_waiting:
        sent = []
        for request in (changing, client.delete(doomed)):
            sent.append(asyncio.create_task(request))
            await until_waiting(len(sent))
    answers = await asyncio.gather(*sent, return_exceptions=True)
    assert [getattr(answer, "status_code", answer) for answer in answers] == [200, 204]


async def test_changes_to_calendars_take_turns(client, world, database_engine, active_eras):
    """Each one sees what the one before it left."""
    era = (await active_eras(world["id"]))["CE"]
    event = await _event(client, world, "Coronation", **_range(era, (5, 12, 31), (5, 12, 31)))
    gregorian, tally, short = [
        await _calendar(client, world, payload)
        for payload in (
            _gregorian_payload(),
            _tally_payload(),
            {**_gregorian_payload(), "name": "Short", "leap_rules": []},
        )
    ]
    calendars = f"/api/worlds/{world['id']}/calendars"
    one_month_years = _as_payload(short)
    one_month_years["months"] = one_month_years["months"][:1]
    async with rows_held(database_engine, HOLD_ENTITY, id=event["id"]) as until_waiting:
        requests = []
        for request in (
            _activate(client, world, gregorian),
            _activate(client, world, tally),
            client.delete(f"{calendars}/{gregorian['id']}"),
            client.delete(f"{calendars}/{tally['id']}"),
            _activate(client, world, gregorian),
            _activate(client, world, short),
            # Active by now, and the event is in another month than its first.
            client.patch(f"{calendars}/{short['id']}", json=one_month_years),
        ):
            requests.append(asyncio.create_task(request))
            await until_waiting(len(requests))
    answers = [(await request).status_code for request in requests]
    assert answers == [200, 200, 204, 409, 404, 200, 409]
    assert await _eras_in_use(database_engine) == {short["eras"][1]["id"]}


@pytest.mark.parametrize("table", ["relationships", "map_features"])
async def test_something_deleted_during_a_switch_is_gone(
    client, world, database_engine, active_eras, table
):
    era = (await active_eras(world["id"]))["CE"]
    await _store_on_everything(
        database_engine, world, [_range(era, (year,), (year,)) for year in (1000, 1001)]
    )
    gregorian = await _calendar(client, world, _gregorian_payload())
    delete = f"DELETE FROM {table} WHERE start_year = :year"
    async with rows_held(database_engine, delete, year=1000) as until_waiting:
        switch = asyncio.create_task(_activate(client, world, gregorian))
        await until_waiting(1)
    resp = await switch
    assert (resp.status_code, resp.json()["converted_dates"]) == (200, 10), resp.text


async def test_a_world_deleted_meanwhile_is_404(client, world, database_engine, active_eras):
    era = (await active_eras(world["id"]))["CE"]
    dates = {"start_era_id": era, "start_year": 5}
    things = [await _dated_things(client, database_engine, world, n) for n in range(2)]
    stored = [await _created(client, url, payload) for url, payload in things[0]]
    dated = await _event(client, world, "Founding", **dates)
    [simple] = await _get_calendars(client, world["id"])
    gregorian = await _calendar(client, world, _gregorian_payload())
    calendars = f"/api/worlds/{world['id']}/calendars"
    requests = [
        *(client.post(url, json=payload | dates) for url, payload in things[1]),
        *(client.patch(url, json=dates) for url in stored),
        client.post(f"/api/worlds/{world['id']}/entities/{dated['id']}/duplicate"),
        _activate(client, world, gregorian),
        client.patch(f"{calendars}/{simple['id']}", json=_as_payload(simple)),
        client.delete(f"{calendars}/{gregorian['id']}"),
    ]
    delete = "DELETE FROM worlds WHERE id = :id"
    async with rows_held(database_engine, delete, id=world["id"]) as until_waiting:
        sent = [asyncio.create_task(request) for request in requests]
        await until_waiting(len(sent))
    answers = await asyncio.gather(*sent)
    assert [resp.status_code for resp in answers] == [404] * len(sent)


@pytest.mark.parametrize(("change", "answer"), [("removed", 404), ("demoted", 403)])
async def test_dates_are_not_saved_by_who_may_not_edit_after_the_wait(
    client, world, bob, grant_role, database_engine, active_eras, change, answer
):
    """They wait for a switch and, behind it, for the change to their role."""
    editor, user = bob
    await grant_role(world["id"], user["id"], "editor")
    member = f"/api/worlds/{world['id']}/members/{user['id']}"
    era = (await active_eras(world["id"]))["CE"]
    gregorian = await _calendar(client, world, _gregorian_payload())
    dates = {"start_era_id": gregorian["eras"][1]["id"], "start_year": 5}
    founding = await _event(client, world, "Founding", start_era_id=era, start_year=1000)
    things = [await _dated_things(client, database_engine, world, n) for n in range(2)]
    stored = [await _created(client, url, payload) for url, payload in things[0]]
    requests = [
        _activate(client, world, gregorian),
        client.delete(member)
        if change == "removed"
        else client.patch(member, json={"role": "viewer"}),
        *(editor.post(url, json=payload | dates) for url, payload in things[1]),
        *(editor.patch(url, json=dates) for url in stored),
        editor.post(f"/api/worlds/{world['id']}/entities/{founding['id']}/duplicate"),
    ]
    async with rows_held(database_engine, HOLD_ENTITY, id=founding["id"]) as until_waiting:
        sent = []
        for request in requests:
            sent.append(asyncio.create_task(request))
            await until_waiting(len(sent))
    switched, changed, *saves = await asyncio.gather(*sent)
    assert (switched.status_code, changed.status_code // 100) == (200, 2)
    assert [resp.status_code for resp in saves] == [answer] * 7
    dated = {model: len(rows) for model, rows in (await _stored_dates(database_engine)).items()}
    assert dated == {Entity: 1, EntityVersion: 1, Relationship: 0, MapFeature: 0}


async def test_calendars_are_not_changed_by_who_is_no_owner_after_the_wait(
    client, world, bob, grant_role, database_engine, active_eras
):
    _, user = bob
    await grant_role(world["id"], user["id"], "editor")
    era = (await active_eras(world["id"]))["CE"]
    founding = await _event(client, world, "Founding", start_era_id=era, start_year=5)
    gregorian = await _calendar(client, world, _gregorian_payload())
    tally = await _calendar(client, world, _tally_payload())
    url = f"/api/worlds/{world['id']}/calendars/{tally['id']}"
    requests = [
        _activate(client, world, gregorian),
        client.post(f"/api/worlds/{world['id']}/transfer", json={"user_id": user["id"]}),
        _activate(client, world, tally),
        client.patch(url, json=_as_payload(tally) | {"name": "Renamed"}),
        client.delete(url),
    ]
    async with rows_held(database_engine, HOLD_ENTITY, id=founding["id"]) as until_waiting:
        sent = []
        for request in requests:
            sent.append(asyncio.create_task(request))
            await until_waiting(len(sent))
    answers = await asyncio.gather(*sent)
    assert [resp.status_code for resp in answers] == [200, 200, 403, 403, 403]
    after = {
        c["id"]: (c["name"], c["is_active"]) for c in await _get_calendars(client, world["id"])
    }
    assert after[gregorian["id"]] == ("Gregorian", True)
    assert after[tally["id"]] == (tally["name"], False)


async def test_a_lock_on_the_calendars_outlasts_making_one(world, database_engine):
    """Making one commits, which lets go of all locks."""
    wid = uuid.UUID(world["id"])
    async with database_engine.begin() as conn:
        await conn.execute(text("DELETE FROM calendars WHERE world_id = :w"), {"w": wid})
    async with AsyncSession(database_engine, expire_on_commit=False) as db:
        owner = await db.scalar(select(User).join(World, World.owner_id == User.id))
        calendar = await calendar_store.lock_calendars(db, wid, owner)
        assert (calendar.name, calendar.is_active) == ("Simple Reckoning", True)
        async with database_engine.connect() as other:
            change = "SELECT 1 FROM worlds WHERE id = :w FOR NO KEY UPDATE NOWAIT"
            with pytest.raises(DBAPIError, match="could not obtain lock"):
                await other.execute(text(change), {"w": wid})


async def test_saves_and_switches_all_at_once(client, world, database_engine, active_eras):
    """Nobody waits for each other in a circle, and no date is left behind in a
    calendar that isn't active."""
    eras = [(await active_eras(world["id"]))["CE"]]
    calendars = await _get_calendars(client, world["id"])
    for payload in (_gregorian_payload(), _tally_payload()):
        calendars.append(await _calendar(client, world, payload))
        eras.append(calendars[-1]["eras"][-1]["id"])

    def dates(era: str, year: int) -> dict:
        return _range(era, (year, 2, 7), (year + 1,))

    things = [await _dated_things(client, database_engine, world, n) for n in range(4)]
    stored = [
        await _created(client, url, payload | dates(eras[0], 10 + n))
        for n, several in enumerate(things)
        for url, payload in several
    ]
    entities = [url for url in stored if "/entities/" in url]
    ids = [url.rsplit("/", 1)[1] for url in entities]
    batch = f"/api/worlds/{world['id']}/entities/batch"
    for turn in range(1, 6):
        text_field = {"entities": "body", "relationships": "note", "features": "label"}
        saves = [
            _activate(client, world, calendars[turn % 3]),
            *(
                client.patch(url, json={text_field[url.split("/")[-2]]: f"[[Siege 1]] {turn}"})
                for url in stored
            ),
            *(
                client.patch(url, json=dates(eras[(turn + n) % 3], 20 + n))
                for n, url in enumerate(stored)
            ),
            client.patch(entities[turn % 4], json={"name": f"Siege {turn}"}),
            client.post(f"{entities[0]}/duplicate"),
            client.post(things[0][0][0], json=things[0][0][1] | dates(eras[turn % 3], 30)),
            client.post(batch, json={"operation": "add_tags", "entity_ids": ids, "tags": ["a"]}),
            client.post(
                batch, json={"operation": "remove_tags", "entity_ids": ids[::-1], "tags": ["a"]}
            ),
            _activate(client, world, calendars[(turn + 1) % 3]),
        ]
        answers = await asyncio.gather(*saves)
        assert {resp.status_code for resp in answers} <= {200, 201, 404, 409, 422}
        assert {answers[0].status_code, answers[-1].status_code} == {200}

        [active] = [c for c in await _get_calendars(client, world["id"]) if c["is_active"]]
        assert await _eras_in_use(database_engine) <= {era["id"] for era in active["eras"]}
    # What an entity says now is what its newest version says.
    for url in entities:
        entity = (await client.get(url)).json()
        newest = (await client.get(f"{url}/versions")).json()["total"]
        version = (await client.get(f"{url}/versions/{newest}")).json()
        assert {f: version[f] for f in DATE_FIELDS} == {f: entity[f] for f in DATE_FIELDS}
    resp = await client.get(f"/api/worlds/{world['id']}/timeline?relationships=true")
    assert resp.status_code == 200, resp.text


async def test_edits_of_the_months_and_saves_all_at_once(client, world, database_engine):
    """Nobody waits for each other in a circle, and a date that nobody changes
    stays in its month."""
    calendar = await _active_gregorian(client, world)
    era = calendar["eras"][1]["id"]
    things = [await _dated_things(client, database_engine, world, n) for n in range(6)]
    stored = [
        await _created(client, url, payload | _range(era, (10 + n, 8, 20), (11 + n, 9)))
        for n, several in enumerate(things)
        for url, payload in several
    ]
    dated, untouched = stored[:9], {url.rsplit("/", 1)[1] for url in stored[9:]}
    entities = [url for url in stored if "/entities/" in url]
    ids = [url.rsplit("/", 1)[1] for url in entities]
    base = f"/api/worlds/{world['id']}"
    new = {month["name"]: month for month in [*_gregorian_payload()["months"], FESTIVAL]}
    *year, festival = new
    orders = [
        [*year[::-1], festival],
        year,
        [festival, *year[6:], *year[:6]],
        [*year[1:], festival],
    ]

    def edit(names: list[str]):
        kept = {month["name"]: month for month in _as_payload(calendar)["months"]}
        payload = _with_months(calendar, [kept.get(name, new[name]) for name in names])
        return client.patch(f"{base}/calendars/{calendar['id']}", json=payload)

    def batch(operation: str, entity_ids: list[str]):
        payload = {"operation": operation, "entity_ids": entity_ids, "tags": ["a"]}
        return client.post(f"{base}/entities/batch", json=payload)

    text_field = {"entities": "body", "relationships": "note", "features": "label"}
    first_edits = []
    for turn in range(1, 7):
        answers = await asyncio.gather(
            edit(orders[turn % 4]),
            *(
                client.patch(url, json={text_field[url.split("/")[-2]]: f"[[Siege 1]] {turn}"})
                for url in stored
            ),
            *(
                client.patch(url, json=_range(era, (20 + turn, 2 + n, 28), (22 + turn,)))
                for n, url in enumerate(dated)
            ),
            client.post(
                things[0][0][0], json=things[0][0][1] | _range(era, (30, turn, 1), (30, turn, 2))
            ),
            batch("add_tags", ids),
            batch("remove_tags", ids[::-1]),
            edit(orders[(turn + 1) % 4]),
        )
        assert {resp.status_code for resp in answers} <= {200, 201, 404, 409, 422}
        first_edits.append(answers[0].status_code)

        [calendar] = [c for c in await _get_calendars(client, world["id"]) if c["is_active"]]
        in_words = _in_words(await _stored_dates(database_engine), calendar)
        months = [
            (row[2], row[6])
            for model in (Entity, Relationship, MapFeature)
            for (key,), row in in_words[model].items()
            if str(key) in untouched
        ]
        assert months == [("August", "September")] * len(untouched)
    assert first_edits.count(200) >= 2, first_edits
    # What an entity says now is what its newest version says.
    for url in entities:
        entity = (await client.get(url)).json()
        newest = (await client.get(f"{url}/versions")).json()["total"]
        version = (await client.get(f"{url}/versions/{newest}")).json()
        assert {f: version[f] for f in DATE_FIELDS} == {f: entity[f] for f in DATE_FIELDS}
