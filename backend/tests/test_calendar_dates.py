"""The calendar-aware date seam (app/services/dates.py): completeness,
sort-key semantics, range validity, and the migration ordering-preservation
proof — v1.0 tuple order == Simple Reckoning world-day order, exactly."""

import random
import uuid

from app.services import dates
from app.services.calendars import CalendarDef, EraDef, MonthDef, to_world_day

BE = uuid.uuid4()
CE = uuid.uuid4()
SIMPLE = CalendarDef(
    eras=(
        EraDef(0, "Before Epoch", "BE", None, True, id=BE),
        EraDef(1, "Common Epoch", "CE", None, False, id=CE),
    ),
    months=tuple(MonthDef(i, f"Month {i + 1}", 31, False) for i in range(12)),
    weekdays=(),
    leap_rules=(),
)


def _range(se=None, sy=None, sm=None, sd=None, ee=None, ey=None, em=None, ed=None):
    return {
        "start_era_id": se,
        "start_year": sy,
        "start_month": sm,
        "start_day": sd,
        "end_era_id": ee,
        "end_year": ey,
        "end_month": em,
        "end_day": ed,
    }


def test_date_fields_shape_is_stable():
    assert dates.DATE_FIELDS == (
        "start_era_id",
        "start_year",
        "start_month",
        "start_day",
        "end_era_id",
        "end_year",
        "end_month",
        "end_day",
    )


def test_completeness_chain():
    assert dates.validate_dates(SIMPLE, _range(se=CE, sy=500, sm=3, sd=12)) is None
    assert dates.validate_dates(SIMPLE, _range(se=CE, sy=500)) is None
    assert dates.validate_dates(SIMPLE, _range()) is None  # undated
    assert "day requires" in dates.validate_dates(SIMPLE, _range(se=CE, sy=500, sd=3))
    assert "month requires" in dates.validate_dates(SIMPLE, _range(se=CE, sm=3))
    assert "year requires" in dates.validate_dates(SIMPLE, _range(sy=500))
    # era additionally requires a year (resolved ambiguity: an era-only date
    # has no place on the day-axis — it could not convert on activate)
    assert "era requires" in dates.validate_dates(SIMPLE, _range(se=CE))


def test_calendar_validity_messages():
    assert "unknown era" in dates.validate_dates(SIMPLE, _range(se=uuid.uuid4(), sy=5))
    assert "unknown month" in dates.validate_dates(SIMPLE, _range(se=CE, sy=5, sm=13))
    assert "has 31 days" in dates.validate_dates(SIMPLE, _range(se=CE, sy=5, sm=1, sd=32))
    assert "1 or greater" in dates.validate_dates(SIMPLE, _range(se=CE, sy=0))


def test_sort_key_semantics():
    key = dates.start_sort_key
    # missing month/day = earliest moment, but stays STRICTLY before more
    # specific dates of the same moment (v1.0's "the 500s precedes Jan 500")
    assert key(SIMPLE, CE, 500, None, None) < key(SIMPLE, CE, 500, 1, 1)
    assert key(SIMPLE, CE, 500, 3, None) < key(SIMPLE, CE, 500, 3, 1)
    assert key(SIMPLE, CE, 499, 12, 31) < key(SIMPLE, CE, 500, None, None)
    # backward era: BE 5 < BE 1 < CE 1
    assert key(SIMPLE, BE, 5, None, None) < key(SIMPLE, BE, 1, None, None)
    assert key(SIMPLE, BE, 1, 12, 31) < key(SIMPLE, CE, 1, 1, 1)
    # undated (no year) sorts last
    assert key(SIMPLE, None, None, None, None) > key(SIMPLE, CE, 9999, 12, 31)


def test_range_validation():
    ok = dates.date_range_is_valid
    assert ok(SIMPLE, _range(se=CE, sy=500, ee=CE, ey=500))
    assert ok(SIMPLE, _range(se=BE, sy=5, ee=CE, ey=5))  # spans the epoch
    assert ok(SIMPLE, _range(se=CE, sy=500))  # start-only
    assert ok(SIMPLE, _range())  # undated
    assert not ok(SIMPLE, _range(se=CE, sy=501, ee=CE, ey=500))
    assert not ok(SIMPLE, _range(se=CE, sy=5, ee=BE, ey=5))  # end before epoch
    assert not ok(SIMPLE, _range(se=CE, sy=500, sm=6, ee=CE, ey=500, em=2))
    # v1.0 precision rule preserved: a year-only END precedes a specific start
    assert not ok(SIMPLE, _range(se=CE, sy=500, sm=1, sd=1, ee=CE, ey=500))


def test_migration_ordering_is_preserved_exactly():
    """v1.0 sorted dated items by (year, month or 0, day or 0). The backfill
    maps year>0 to CE year and year<=0 to BE 1-year on uniform 31-day months.
    Prove the new key induces the IDENTICAL total order on random v1.0 data."""
    rnd = random.Random(20260717)
    samples = []
    for _ in range(2000):
        y = rnd.randint(-300, 300)
        m = rnd.choice([None] + list(range(1, 13)))
        d = rnd.choice([None] + list(range(1, 32))) if m else None
        samples.append((y, m, d))

    def old_key(s):
        y, m, d = s
        return (y, m or 0, d or 0)

    def new_key(s):
        y, m, d = s
        era, yy = (CE, y) if y > 0 else (BE, 1 - y)
        return dates.start_sort_key(SIMPLE, era, yy, m, d)

    assert sorted(samples, key=old_key) == sorted(samples, key=new_key)


def test_sort_key_matches_world_day():
    key = dates.start_sort_key(SIMPLE, CE, 521, 4, None)
    assert key == (0, to_world_day(SIMPLE, 1, 521, 3, 1), 4, 0)
