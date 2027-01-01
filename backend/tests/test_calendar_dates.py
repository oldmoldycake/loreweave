"""The calendar-aware date seam (app/services/dates.py): completeness,
sort-key semantics, range validity, and the migration ordering-preservation
proof — v1.0 tuple order == Simple Reckoning world-day order, exactly."""

import random
import uuid

import pytest
from sqlalchemy import Integer, Uuid, column, select, values

from app.services import dates
from app.services.calendars import (
    CalendarDef,
    EraDef,
    LeapRuleDef,
    MonthDef,
    axis_year,
    month_length,
    to_world_day,
    validate_date,
    validate_definition,
)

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


def test_a_range_may_end_within_the_period_it_starts_in():
    ok = dates.date_range_is_valid
    # An end without a month or day is some time in that year or month.
    assert ok(SIMPLE, _range(se=CE, sy=1000, sm=5, ee=CE, ey=1000))
    assert ok(SIMPLE, _range(se=CE, sy=1000, sm=12, sd=31, ee=CE, ey=1000))
    assert ok(SIMPLE, _range(se=CE, sy=1000, sm=5, sd=30, ee=CE, ey=1000, em=5))
    assert ok(SIMPLE, _range(se=CE, sy=1000, ee=CE, ey=1000, em=1, ed=1))
    assert ok(SIMPLE, _range(se=BE, sy=5, sm=5, ee=BE, ey=5))
    # It can't be over before the start.
    assert not ok(SIMPLE, _range(se=CE, sy=1000, ee=CE, ey=999))
    assert not ok(SIMPLE, _range(se=CE, sy=1000, sm=1, sd=1, ee=CE, ey=999, em=12, ed=31))
    assert not ok(SIMPLE, _range(se=CE, sy=1000, sm=5, sd=1, ee=CE, ey=1000, em=4))
    assert not ok(SIMPLE, _range(se=CE, sy=1000, sm=5, sd=30, ee=CE, ey=1000, em=5, ed=29))
    assert not ok(SIMPLE, _range(se=BE, sy=5, ee=BE, ey=6))  # years count down
    assert not ok(SIMPLE, _range(se=CE, sy=1, ee=BE, ey=1))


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


# Few and short months, so that random dates often meet: the same day in
# several precisions, both sides of a new year, and of a new era.
CALENDARS = {
    "simple": SIMPLE,
    "leap rules": CalendarDef(
        eras=(EraDef(0, "Common", "CE", None, False, id=uuid.uuid4()),),
        months=(
            MonthDef(0, "Thaw", 3, False),
            MonthDef(1, "Feast Day", 1, True),  # none in every 4th year
            MonthDef(2, "Harvest", 2, False),
            MonthDef(3, "Leap Day", 1, True),  # nor of this in every 3rd
        ),
        weekdays=(),
        leap_rules=(LeapRuleDef(4, 1, -1), LeapRuleDef(3, 3, -1), LeapRuleDef(2, 0, 2)),
        anchor_day_offset=40,
    ),
    "four eras": CalendarDef(
        eras=(
            EraDef(0, "Dawn", "DA", 9, True, id=uuid.uuid4()),
            EraDef(1, "First Age", "FA", 4, False, id=uuid.uuid4()),
            EraDef(2, "Second Age", "SA", 1, False, id=uuid.uuid4()),
            EraDef(3, "Third Age", "TA", None, False, id=uuid.uuid4()),
        ),
        months=(MonthDef(0, "Rest", 1, True), MonthDef(1, "Work", 3, False)),
        weekdays=(),
        leap_rules=(LeapRuleDef(2, 0, -1), LeapRuleDef(5, 1, 1)),
    ),
}


async def _database_order(engine, cal: CalendarDef, stored: list[tuple]) -> list[tuple]:
    """(era id, year, month, day) tuples in start_order; equals stay as given."""
    table = values(
        column("position", Integer),
        column("start_era_id", Uuid),
        column("start_year", Integer),
        column("start_month", Integer),
        column("start_day", Integer),
        name="stored",
    ).data([(i, *date) for i, date in enumerate(stored)])
    query = select(table.c.position).order_by(*dates.start_order(cal, table.c), table.c.position)
    async with engine.connect() as conn:
        return [stored[i] for i in await conn.scalars(query)]


def _random_date(rng: random.Random, cal: CalendarDef) -> tuple | None:
    """A valid date of any precision; None for the one kind on which the two
    orders differ: a month that has no days that year, nor any after it."""
    era = rng.choice(cal.eras)
    year = rng.randint(1, min(era.year_count or 12, 12))
    lengths = [
        month_length(cal, axis_year(cal, era.position, year), m) for m in range(len(cal.months))
    ]
    month = rng.randrange(len(cal.months))
    precision = rng.choice(["year", "month", "day", "day"])
    if precision == "year":
        return era.id, year, None, None
    if precision == "day" and lengths[month]:
        return era.id, year, month + 1, rng.randint(1, lengths[month])
    return (era.id, year, month + 1, None) if any(lengths[month:]) else None


@pytest.mark.parametrize("name", CALENDARS)
async def test_the_database_orders_dates_like_the_sort_key(database_engine, name):
    cal = CALENDARS[name]
    validate_definition(cal)
    rng = random.Random(20261231)
    stored = [date for _ in range(600) if (date := _random_date(rng, cal))]
    for era_id, year, month, day in stored:
        month_position = month - 1 if month else None
        validate_date(cal, dates.engine.era_position(cal, era_id), year, month_position, day)
    # No place in time: no year, or no era, whatever else is there.
    stored += [(None, None, None, None), (None, 3, 2, 1), (None, 1, None, None)] * 3
    rng.shuffle(stored)

    expected = sorted(stored, key=lambda date: dates.start_sort_key(cal, *date))
    assert await _database_order(database_engine, cal, stored) == expected


async def test_the_database_keeps_a_month_without_days_in_its_year(database_engine):
    """The one known difference. Year 4 has no Feast Day, so it would start
    where year 5 does, and start_sort_key puts it among the first of year 5."""
    era = uuid.uuid4()
    cal = CalendarDef(
        eras=(EraDef(0, "Common", "CE", None, False, id=era),),
        months=(MonthDef(0, "Thaw", 30, False), MonthDef(1, "Feast Day", 1, True)),
        weekdays=(),
        leap_rules=(LeapRuleDef(4, 1, -1),),
    )
    validate_definition(cal)
    feast_day, year_5, thaw_1, thaw_2 = [
        (era, 4, 2, None),
        (era, 5, None, None),
        (era, 5, 1, 1),
        (era, 5, 1, 2),
    ]
    stored = [thaw_2, year_5, feast_day, thaw_1]
    in_database = await _database_order(database_engine, cal, stored)
    assert in_database == [feast_day, year_5, thaw_1, thaw_2]
    by_key = sorted(stored, key=lambda date: dates.start_sort_key(cal, *date))
    assert by_key == [year_5, thaw_1, feast_day, thaw_2]
