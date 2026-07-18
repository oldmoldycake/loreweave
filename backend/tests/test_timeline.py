"""World timeline: dated entities (+optional dated relationships), ordered
through the shared date seam (app/services/dates.py)."""

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.services import calendar_store
from app.services import timeline as timeline_svc


async def _type_ids(client, wid) -> dict[str, str]:
    types = (await client.get(f"/api/worlds/{wid}/entities/types")).json()
    return {t["key"]: t["id"] for t in types}


async def _create_entity(client, wid, type_id, name, **extra) -> dict:
    resp = await client.post(
        f"/api/worlds/{wid}/entities",
        json={"entity_type_id": type_id, "name": name, **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _seed_events(client, world, eras) -> dict[str, dict]:
    """Deliberately created OUT of chronological order."""
    wid = world["id"]
    types = await _type_ids(client, wid)
    ce = eras["CE"]
    return {
        "siege_april": await _create_entity(
            client,
            wid,
            types["event"],
            "Siege of Port Amber",
            start_era_id=ce,
            start_year=521,
            start_month=4,
        ),
        "sundering": await _create_entity(
            client,
            wid,
            types["event"],
            "The Sundering",
            start_era_id=eras["BE"],
            start_year=1,
        ),
        "coronation": await _create_entity(
            client,
            wid,
            types["event"],
            "Coronation",
            start_era_id=ce,
            start_year=521,
        ),
        "gullwing": await _create_entity(
            client,
            wid,
            types["event"],
            "Loss of the Gullwing",
            start_era_id=ce,
            start_year=538,
            start_month=9,
            start_day=12,
        ),
        "undated": await _create_entity(
            client,
            wid,
            types["event"],
            "Some Day, Maybe",
        ),
        "person": await _create_entity(
            client,
            wid,
            types["person"],
            "Queen Maravel",
            start_era_id=ce,
            start_year=498,
        ),
    }


async def test_timeline_orders_dated_entities(client, world, active_eras):
    await _seed_events(client, world, await active_eras(world["id"]))
    resp = await client.get(f"/api/worlds/{world['id']}/timeline")
    assert resp.status_code == 200
    body = resp.json()
    names = [e["name"] for e in body["entities"]]
    # sorted by (year, month-or-0, day-or-0); month-less 521 precedes April 521;
    # undated entities are excluded entirely
    assert names == [
        "The Sundering",
        "Queen Maravel",
        "Coronation",
        "Siege of Port Amber",
        "Loss of the Gullwing",
    ]
    assert body["truncated"] is False
    assert body["relationships"] == []  # overlay is opt-in


async def test_timeline_type_filter(client, world, active_eras):
    await _seed_events(client, world, await active_eras(world["id"]))
    resp = await client.get(f"/api/worlds/{world['id']}/timeline", params={"types": ["event"]})
    names = [e["name"] for e in resp.json()["entities"]]
    assert "Queen Maravel" not in names
    assert "The Sundering" in names


async def test_timeline_relationship_overlay(client, world, active_eras):
    wid = world["id"]
    eras = await active_eras(wid)
    entities = await _seed_events(client, world, eras)
    rel_types = (await client.get(f"/api/worlds/{wid}/relationships/types")).json()
    born_in = next(t for t in rel_types if t["key"] == "born-in")
    ally_of = next(t for t in rel_types if t["key"] == "ally-of")
    # a dated relationship...
    resp = await client.post(
        f"/api/worlds/{wid}/relationships",
        json={
            "relationship_type_id": born_in["id"],
            "source_entity_id": entities["person"]["id"],
            "target_entity_id": entities["sundering"]["id"],
            "start_era_id": eras["CE"],
            "start_year": 498,
        },
    )
    assert resp.status_code == 201
    # ...and an undated one that must stay off the timeline
    resp = await client.post(
        f"/api/worlds/{wid}/relationships",
        json={
            "relationship_type_id": ally_of["id"],
            "source_entity_id": entities["coronation"]["id"],
            "target_entity_id": entities["siege_april"]["id"],
        },
    )
    assert resp.status_code == 201

    resp = await client.get(f"/api/worlds/{wid}/timeline", params={"relationships": "true"})
    body = resp.json()
    assert len(body["relationships"]) == 1
    item = body["relationships"][0]
    assert item["label"] == "born in"  # forward label, source→target
    assert item["type_key"] == "born-in"
    assert item["source"]["name"] == "Queen Maravel"
    assert item["target"]["name"] == "The Sundering"
    assert item["start_year"] == 498


async def test_timeline_tie_breaks_same_date_by_name(client, world, active_eras):
    """Pins the ordering contract for same-dated items: with no SQL ORDER BY,
    Postgres row order for ties is plan-dependent, so the service must apply
    a deterministic tie-break (name, then id) after the shared sort key.
    Creation order is deliberately scrambled and does not match name order,
    so a passing test here isn't just insertion-order luck."""
    wid = world["id"]
    types = await _type_ids(client, wid)
    ce = (await active_eras(wid))["CE"]
    await _create_entity(
        client,
        wid,
        types["event"],
        "Zeta Landing",
        start_era_id=ce,
        start_year=300,
        start_month=6,
        start_day=15,
    )
    await _create_entity(
        client,
        wid,
        types["event"],
        "Beta Founding",
        start_era_id=ce,
        start_year=300,
        start_month=2,
    )
    await _create_entity(
        client,
        wid,
        types["event"],
        "Alpha Landing",
        start_era_id=ce,
        start_year=300,
        start_month=6,
        start_day=15,
    )
    await _create_entity(
        client,
        wid,
        types["event"],
        "Mid Landing",
        start_era_id=ce,
        start_year=300,
        start_month=6,
        start_day=15,
    )

    resp = await client.get(f"/api/worlds/{wid}/timeline")
    assert resp.status_code == 200
    names = [e["name"] for e in resp.json()["entities"]]
    assert names == [
        "Beta Founding",  # same year, earlier month — not part of the tie
        "Alpha Landing",
        "Mid Landing",
        "Zeta Landing",  # exact-date tie, by name
    ]


async def test_timeline_requires_membership(client, bob, world):
    bob_client, _ = bob
    resp = await bob_client.get(f"/api/worlds/{world['id']}/timeline")
    assert resp.status_code == 404  # non-members get 404, never 403


async def test_timeline_cap_sets_truncated_flag(client, database_engine, world, active_eras):
    await _seed_events(client, world, await active_eras(world["id"]))
    async with AsyncSession(database_engine) as session:
        cal = await calendar_store.get_active_calendar_def(session, uuid.UUID(world["id"]))
        items, truncated = await timeline_svc.dated_entities(
            session, uuid.UUID(world["id"]), [], cal, cap=2
        )
    assert len(items) == 2
    assert truncated is True
    # cap keeps the EARLIEST items (sort happens before the cut)
    assert items[0].name == "The Sundering"


async def _tally_active(client, wid) -> dict:
    """Define + activate the bespoke fixture calendar; returns abbr->era-id."""
    payload = {
        "name": "Tally of the Weave",
        "description": "",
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
    resp = await client.post(f"/api/worlds/{wid}/calendars", json=payload)
    assert resp.status_code == 201, resp.text
    cal = resp.json()
    resp = await client.post(f"/api/worlds/{wid}/calendars/{cal['id']}/activate")
    assert resp.status_code == 200, resp.text
    return {e["abbreviation"]: e["id"] for e in cal["eras"]}


async def test_timeline_orders_across_eras_backward_years_and_leap_days(client, world):
    """The whole reason v1.5 exists: a backward first era (DY 40 < DY 1),
    an era boundary (FW 300 < SW 1), and an intercalary leap day (Feast of
    the Loom day 3 exists only in leap years) must order correctly."""
    wid = world["id"]
    eras = await _tally_active(client, wid)
    types = await _type_ids(client, wid)
    ev = types["event"]
    await _create_entity(client, wid, ev, "Second Dawn", start_era_id=eras["SW"], start_year=1)
    await _create_entity(
        client,
        wid,
        ev,
        "Last Thread",
        start_era_id=eras["FW"],
        start_year=300,
        start_month=8,
        start_day=30,
    )
    await _create_entity(client, wid, ev, "Deep Past", start_era_id=eras["DY"], start_year=40)
    await _create_entity(
        client,
        wid,
        ev,
        "Eve of the Weave",
        start_era_id=eras["DY"],
        start_year=1,
        start_month=8,
        start_day=30,
    )
    await _create_entity(
        client,
        wid,
        ev,
        "Leap Feast",
        start_era_id=eras["FW"],
        start_year=5,
        start_month=6,
        start_day=3,
    )  # leap-only third day
    await _create_entity(
        client,
        wid,
        ev,
        "First Thread",
        start_era_id=eras["FW"],
        start_year=1,
        start_month=1,
        start_day=1,
    )

    resp = await client.get(f"/api/worlds/{wid}/timeline")
    assert resp.status_code == 200
    entities = resp.json()["entities"]
    assert [e["name"] for e in entities] == [
        "Deep Past",
        "Eve of the Weave",
        "First Thread",
        "Leap Feast",
        "Last Thread",
        "Second Dawn",
    ]
    # items carry the era ids the frontend renders with
    assert entities[0]["start_era_id"] == eras["DY"]
    assert entities[-1]["start_era_id"] == eras["SW"]
    assert entities[-1]["end_era_id"] is None


async def test_leap_day_valid_only_in_leap_years(client, world):
    wid = world["id"]
    eras = await _tally_active(client, wid)
    types = await _type_ids(client, wid)
    resp = await client.post(
        f"/api/worlds/{wid}/entities",
        json={
            "entity_type_id": types["event"],
            "name": "Impossible Feast",
            "start_era_id": eras["FW"],
            "start_year": 6,
            "start_month": 6,
            "start_day": 3,  # FW 6 is not a leap year
        },
    )
    assert resp.status_code == 422
    assert "Feast of the Loom has 2 days" in resp.json()["detail"]


async def test_timeline_relationship_items_carry_era_ids(client, world, active_eras):
    wid = world["id"]
    eras = await active_eras(wid)
    entities = await _seed_events(client, world, eras)
    rel_types = (await client.get(f"/api/worlds/{wid}/relationships/types")).json()
    born_in = next(t for t in rel_types if t["key"] == "born-in")
    resp = await client.post(
        f"/api/worlds/{wid}/relationships",
        json={
            "relationship_type_id": born_in["id"],
            "source_entity_id": entities["person"]["id"],
            "target_entity_id": entities["sundering"]["id"],
            "start_era_id": eras["CE"],
            "start_year": 498,
        },
    )
    assert resp.status_code == 201
    resp = await client.get(f"/api/worlds/{wid}/timeline", params={"relationships": "true"})
    item = resp.json()["relationships"][0]
    assert item["start_era_id"] == eras["CE"]
    assert item["end_era_id"] is None
