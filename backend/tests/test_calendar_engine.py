"""Conversion-engine suite: golden values, a brute-force day-walker oracle,
and seeded randomized property tests (round-trip, successor, monotonicity).

Pure — no DB fixtures. The same golden fixtures are byte-mirrored into the
frontend suite (engine.golden.ts) so the twin engines cannot drift.
"""

import json
import random
from pathlib import Path

import pytest

from app.services.calendars import (
    CalendarDateError,
    CalendarDef,
    EraDef,
    LeapRuleDef,
    MonthDef,
    axis_year,
    earliest_world_day,
    from_world_day,
    month_length,
    period_bounds,
    to_world_day,
    validate_date,
    validate_definition,
    weekday_of,
)

FIXTURES = json.loads((Path(__file__).parent / "fixtures" / "calendar_golden.json").read_text())


def def_from_json(spec: dict) -> CalendarDef:
    return CalendarDef(
        anchor_day_offset=spec["anchor_day_offset"],
        epoch_weekday=spec["epoch_weekday"],
        eras=tuple(
            EraDef(
                position=i,
                name=e["name"],
                abbreviation=e["abbreviation"],
                year_count=e["year_count"],
                counts_backward=e["counts_backward"],
            )
            for i, e in enumerate(spec["eras"])
        ),
        months=tuple(
            MonthDef(position=i, name=n, day_count=d, is_intercalary=inter)
            for i, (n, d, inter) in enumerate(spec["months"])
        ),
        weekdays=tuple(spec["weekdays"]),
        leap_rules=tuple(LeapRuleDef(*r) for r in spec["leap_rules"]),
    )


GREGORIAN = def_from_json(FIXTURES["calendars"]["gregorian"])
TALLY = def_from_json(FIXTURES["calendars"]["tally"])
HOLLOW = def_from_json(FIXTURES["calendars"]["hollow"])
SIMPLE = CalendarDef(  # the migration default, tested here ahead of Task 2
    eras=(
        EraDef(0, "Before Epoch", "BE", None, True),
        EraDef(1, "Common Epoch", "CE", None, False),
    ),
    months=tuple(MonthDef(i, f"Month {i + 1}", 31, False) for i in range(12)),
    weekdays=tuple(
        ["Firstday", "Secondday", "Thirdday", "Fourthday", "Fifthday", "Sixthday", "Seventhday"]
    ),
    leap_rules=(),
)
ALL = {"gregorian": GREGORIAN, "tally": TALLY, "simple": SIMPLE}


# --- brute-force oracle: dumb year-by-year walker -------------------------


def oracle_to_world_day(cal, era_pos, year, month_pos, day):
    ay = axis_year(cal, era_pos, year)
    wd = 0
    if ay >= 1:
        for y in range(1, ay):
            wd += sum(month_length(cal, y, p) for p in range(len(cal.months)))
    else:
        for y in range(ay, 1):
            wd -= sum(month_length(cal, y, p) for p in range(len(cal.months)))
    for p in range(month_pos):
        wd += month_length(cal, ay, p)
    return wd + day - 1 + cal.anchor_day_offset


def oracle_weekday(cal, world_day):
    """Counts non-intercalary days one by one — the weekday cycle pauses
    over intercalary months."""
    era_pos, year, month_pos, day = from_world_day(cal, world_day)
    if cal.months[month_pos].is_intercalary:
        return None
    local = world_day - cal.anchor_day_offset
    n, step = 0, 1 if local >= 0 else -1
    rng = range(0, local) if local >= 0 else range(-1, local - 1, -1)
    for d in rng:
        _, _, mp, _ = from_world_day(cal, d + cal.anchor_day_offset)
        if not cal.months[mp].is_intercalary:
            n += step
    return (cal.epoch_weekday + n) % len(cal.weekdays)


# --- golden values --------------------------------------------------------


@pytest.mark.parametrize("name", ["gregorian", "tally"])
def test_golden_values(name):
    cal = ALL[name]
    abbr_pos = {e.abbreviation: e.position for e in cal.eras}
    for abbr, year, month, day, expected_wd, expected_weekday in FIXTURES["golden"][name]:
        wd = to_world_day(cal, abbr_pos[abbr], year, month - 1, day)
        assert wd == expected_wd, (abbr, year, month, day)
        assert from_world_day(cal, wd) == (abbr_pos[abbr], year, month - 1, day)
        assert weekday_of(cal, wd) == expected_weekday, (abbr, year, month, day)


def test_gregorian_matches_python_toordinal():
    from datetime import date

    for y, m, d in [
        (1, 1, 1),
        (4, 2, 29),
        (100, 3, 1),
        (1900, 2, 28),
        (2000, 2, 29),
        (2026, 7, 17),
        (9999, 12, 31),
    ]:
        wd = to_world_day(GREGORIAN, 1, y, m - 1, d)
        assert wd == date(y, m, d).toordinal() - 1
        assert weekday_of(GREGORIAN, wd) == date(y, m, d).weekday()


# --- oracle agreement + properties (seeded, no new deps) ------------------


@pytest.mark.parametrize("name", ["gregorian", "tally", "simple"])
def test_closed_form_matches_oracle_and_roundtrips(name):
    cal = ALL[name]
    rnd = random.Random(20260717)
    for _ in range(300):
        era_pos = rnd.randrange(len(cal.eras))
        era = cal.eras[era_pos]
        year = rnd.randint(1, era.year_count or 900)
        ay = axis_year(cal, era_pos, year)
        month_pos = rnd.randrange(len(cal.months))
        ml = month_length(cal, ay, month_pos)
        if ml < 1:
            continue
        day = rnd.randint(1, ml)
        wd = to_world_day(cal, era_pos, year, month_pos, day)
        assert wd == oracle_to_world_day(cal, era_pos, year, month_pos, day)
        assert from_world_day(cal, wd) == (era_pos, year, month_pos, day)


@pytest.mark.parametrize("name", ["gregorian", "tally", "simple"])
def test_successor_is_plus_one_world_day(name):
    """Dense window across the era boundary, backward years, leap years and
    intercalary months: every world day round-trips and days are contiguous."""
    cal = ALL[name]
    for wd in range(-800, 800):
        parts = from_world_day(cal, wd)
        assert to_world_day(cal, *parts) == wd


def test_weekday_closed_form_matches_day_walker():
    for wd in range(-450, 450):
        assert weekday_of(TALLY, wd) == oracle_weekday(TALLY, wd), wd


def test_monotonic_across_era_boundary_and_backward_years():
    # DY counts backward: DY 40 < DY 1 < FW 1 < FW 300 < SW 1
    seq = [(0, 40), (0, 1), (1, 1), (1, 300), (2, 1)]
    wds = [to_world_day(TALLY, ep, y, 0, 1) for ep, y in seq]
    assert wds == sorted(wds)
    assert len(set(wds)) == len(wds)


def test_earliest_world_day_partials():
    # missing month/day = earliest moment of the period
    assert earliest_world_day(TALLY, 1, 5) == to_world_day(TALLY, 1, 5, 0, 1)
    assert earliest_world_day(TALLY, 1, 5, 2) == to_world_day(TALLY, 1, 5, 2, 1)


# --- the days of a period --------------------------------------------------


@pytest.mark.parametrize("name", ["gregorian", "tally", "hollow"])
def test_period_bounds_golden_values(name):
    cal = def_from_json(FIXTURES["calendars"][name])
    validate_definition(cal)
    abbr_pos = {e.abbreviation: e.position for e in cal.eras}
    for abbr, year, month, day, first, last in FIXTURES["periods"][name]:
        month_pos = month - 1 if month else None
        bounds = period_bounds(cal, abbr_pos[abbr], year, month_pos, day)
        assert bounds == (first, last), (abbr, year, month, day)


def walk_periods(cal):
    """((era, year, month or None), (first day, last day)) of every year and
    month in order, counted up from the first. 30 years of an open era."""
    years = []
    for era in cal.eras:
        numbers = range(1, (era.year_count or 30) + 1)
        years += [(era, y) for y in (reversed(numbers) if era.counts_backward else numbers)]
    ay = 1 - sum(era.counts_backward for era, _ in years)
    months = range(len(cal.months))
    wd = cal.anchor_day_offset - sum(month_length(cal, y, m) for y in range(ay, 1) for m in months)
    for era, year in years:
        start = wd
        for m in months:
            days = month_length(cal, ay, m)
            yield (era.position, year, m), (wd, wd + max(days, 1) - 1)
            wd += days
        yield (era.position, year, None), (start, wd - 1)
        ay += 1


@pytest.mark.parametrize("cal", [GREGORIAN, TALLY, HOLLOW, SIMPLE])
def test_period_bounds_match_a_walk_through_the_calendar(cal):
    for period, bounds in walk_periods(cal):
        assert period_bounds(cal, *period) == bounds, period


# --- validation -----------------------------------------------------------


def test_validate_date_messages():
    validate_date(TALLY, 1, 5, 5, 3)  # leap year: Feast of the Loom has 3 days
    with pytest.raises(CalendarDateError, match="Feast of the Loom has 2 days"):
        validate_date(TALLY, 1, 6, 5, 3)  # non-leap year: only 2
    with pytest.raises(CalendarDateError, match="unknown era"):
        validate_date(TALLY, 9, 1)
    with pytest.raises(CalendarDateError, match="unknown month"):
        validate_date(TALLY, 1, 1, 8)
    with pytest.raises(CalendarDateError, match="First Weave has only 300 years"):
        validate_date(TALLY, 1, 301)
    with pytest.raises(CalendarDateError, match="year must be 1 or greater"):
        validate_date(TALLY, 1, 0)
    one_day = CalendarDef(
        eras=(EraDef(0, "Age", "A", 1, False),),
        months=(MonthDef(0, "Festival", 1, True),),
        weekdays=(),
        leap_rules=(),
    )
    with pytest.raises(CalendarDateError, match="Age has only 1 year$"):
        validate_date(one_day, 0, 2)
    with pytest.raises(CalendarDateError, match="Festival has 1 day in that year"):
        validate_date(one_day, 0, 1, 0, 2)


def test_from_world_day_unrepresentable():
    no_past = CalendarDef(
        eras=(EraDef(0, "Age", "A", 10, False),),
        months=(MonthDef(0, "Only", 30, False),),
        weekdays=(),
        leap_rules=(),
    )
    with pytest.raises(CalendarDateError, match="precedes the first era"):
        from_world_day(no_past, -1)
    with pytest.raises(CalendarDateError, match="exceeds the final era"):
        from_world_day(no_past, 300)  # 10 years x 30 days = days 0..299


def test_validate_definition_rules():
    validate_definition(TALLY)
    validate_definition(SIMPLE)
    with pytest.raises(CalendarDateError, match="only the first era"):
        validate_definition(
            CalendarDef(
                eras=(EraDef(0, "A", "A", 10, False), EraDef(1, "B", "B", None, True)),
                months=(MonthDef(0, "M", 30, False),),
                weekdays=(),
                leap_rules=(),
            )
        )
    with pytest.raises(CalendarDateError, match="open-ended"):
        validate_definition(
            CalendarDef(  # interior era may not be open
                eras=(EraDef(0, "A", "A", None, False), EraDef(1, "B", "B", None, False)),
                months=(MonthDef(0, "M", 30, False),),
                weekdays=(),
                leap_rules=(),
            )
        )
    with pytest.raises(CalendarDateError, match="at least one forward era"):
        validate_definition(
            CalendarDef(
                eras=(EraDef(0, "A", "A", None, True),),
                months=(MonthDef(0, "M", 30, False),),
                weekdays=(),
                leap_rules=(),
            )
        )
    with pytest.raises(CalendarDateError, match="below zero days"):
        validate_definition(
            CalendarDef(
                eras=(EraDef(0, "A", "A", None, False),),
                months=(MonthDef(0, "M", 2, False),),
                weekdays=(),
                leap_rules=(LeapRuleDef(4, 0, -3),),
            )
        )
    with pytest.raises(CalendarDateError, match="epoch weekday"):
        validate_definition(
            CalendarDef(
                eras=(EraDef(0, "A", "A", None, False),),
                months=(MonthDef(0, "M", 30, False),),
                weekdays=("One", "Two"),
                leap_rules=(),
                epoch_weekday=2,
            )
        )


def test_weekdayless_calendar_returns_none():
    cal = CalendarDef(
        eras=(EraDef(0, "A", "A", None, False),),
        months=(MonthDef(0, "M", 30, False),),
        weekdays=(),
        leap_rules=(),
    )
    assert weekday_of(cal, 5) is None


def test_anchor_day_offset_shifts_shared_axis():
    shifted = CalendarDef(
        eras=SIMPLE.eras,
        months=SIMPLE.months,
        weekdays=SIMPLE.weekdays,
        leap_rules=(),
        anchor_day_offset=1000,
    )
    assert to_world_day(shifted, 1, 1, 0, 1) == 1000
    assert from_world_day(shifted, 1000) == (1, 1, 0, 1)
