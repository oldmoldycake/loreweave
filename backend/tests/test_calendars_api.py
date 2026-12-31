"""Calendar CRUD: nested create, wholesale PATCH diffed in place (kept eras
keep their ids), breaking edits 409 with affected counts, activate converts
every stored date through the shared day-axis in one transaction."""

import uuid

import pytest
from sqlalchemy import text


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


async def _get_calendars(client, wid) -> list[dict]:
    resp = await client.get(f"/api/worlds/{wid}/calendars")
    assert resp.status_code == 200, resp.text
    return resp.json()


def _as_payload(cal: dict) -> dict:
    """CalendarOut -> CalendarPayload (wholesale PATCH round-trip shape).
    Era ids are KEPT — that is how the diff knows which rows survive."""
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
            {"name": m["name"], "day_count": m["day_count"], "is_intercalary": m["is_intercalary"]}
            for m in cal["months"]
        ],
        "weekdays": cal["weekdays"],
        "leap_rules": cal["leap_rules"],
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

    # unknown era id in the payload is 422, not a silent insert
    payload = _as_payload(active)
    payload["eras"][0]["id"] = str(uuid.uuid4())
    resp = await client.patch(url, json=payload)
    assert resp.status_code == 422
    assert "unknown era id" in resp.json()["detail"]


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
    (372 = 37 * 10 + 2). Partial dates keep their precision."""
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
    assert ent["start_year"] == 1  # CE 1 day 0 -> AT year 1; precision kept
    assert ent["start_month"] is None and ent["start_day"] is None

    # timeline order survives conversion (world-day order is invariant)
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
