"""Entity in-world dates (v1.0) and the shared simple-date seam.

The six-nullable-int date columns mirror Relationship exactly (v0.3);
ordering and range validation live in app/services/dates.py — the ONE
module v1.5 swaps for calendar-aware absolute-day-index conversion.
"""
import pytest

from app.services.dates import DATE_FIELDS, date_range_is_valid, start_sort_key


def _range(sy=None, sm=None, sd=None, ey=None, em=None, ed=None):
    return {
        "start_year": sy, "start_month": sm, "start_day": sd,
        "end_year": ey, "end_month": em, "end_day": ed,
    }


def test_date_fields_shape_is_stable():
    assert DATE_FIELDS == (
        "start_year", "start_month", "start_day",
        "end_year", "end_month", "end_day",
    )


def test_sort_key_missing_parts_sort_earliest():
    # month/day None sorts BEFORE month 1 / day 1 of the same period
    assert start_sort_key(500, None, None) < start_sort_key(500, 1, 1)
    assert start_sort_key(500, 3, None) < start_sort_key(500, 3, 1)
    assert start_sort_key(499, 12, 31) < start_sort_key(500, None, None)


def test_sort_key_nulls_last():
    assert start_sort_key(None, None, None) > start_sort_key(9999, 12, 31)
    # negative years (before year zero) still order correctly
    assert start_sort_key(-100, None, None) < start_sort_key(0, None, None)


def test_range_validation():
    assert date_range_is_valid(_range(sy=500, ey=500))
    assert date_range_is_valid(_range(sy=500))          # start-only
    assert date_range_is_valid(_range(ey=500))          # end-only
    assert date_range_is_valid(_range())                # undated
    assert not date_range_is_valid(_range(sy=501, ey=500))
    assert not date_range_is_valid(_range(sy=500, sm=6, ey=500, em=2))


# --- API round-trips -------------------------------------------------------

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


async def test_create_with_dates_roundtrips(client, world):
    resp = await _create(client, world, start_year=0, end_year=1, end_month=2)
    assert resp.status_code == 201
    body = resp.json()
    assert body["start_year"] == 0
    assert body["start_month"] is None
    assert body["end_year"] == 1
    assert body["end_month"] == 2
    # undated create defaults every part to null
    resp = await _create(client, world, name="Undated")
    assert resp.status_code == 201
    assert all(resp.json()[f] is None for f in DATE_FIELDS)


@pytest.mark.parametrize(
    "extra",
    [
        {"start_year": 1, "start_month": 13},
        {"start_year": 1, "start_month": 0},
        {"start_year": 1, "start_day": 32},
        {"end_year": 1, "end_month": 13},
        {"end_year": 1, "end_day": 0},
    ],
)
async def test_month_day_bounds_rejected(client, world, extra):
    assert (await _create(client, world, **extra)).status_code == 422


async def test_end_before_start_rejected(client, world):
    assert (await _create(client, world, start_year=501, end_year=500)).status_code == 422
    resp = await _create(
        client, world, start_year=500, start_month=6, end_year=500, end_month=2
    )
    assert resp.status_code == 422


async def test_patch_dates_and_merged_range_validation(client, world):
    created = (await _create(client, world, start_year=500, end_year=510)).json()
    url = f"/api/worlds/{world['id']}/entities/{created['id']}"
    # merged validation: new end must not precede the EXISTING start
    assert (await client.patch(url, json={"end_year": 499})).status_code == 422
    # explicit null clears (dates are genuinely nullable)
    resp = await client.patch(url, json={"end_year": None, "end_month": None})
    assert resp.status_code == 200
    assert resp.json()["end_year"] is None
    assert resp.json()["start_year"] == 500  # untouched fields survive
    # with the end cleared, an earlier end is now measured against start again
    assert (await client.patch(url, json={"end_year": 505})).status_code == 200
