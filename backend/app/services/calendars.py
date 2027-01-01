"""Custom-calendar conversion engine — pure integer math, no I/O.

A CalendarDef is a frozen snapshot of one calendar (loaded from ORM by
app/services/calendar_store.py, or built in tests / the TS twin mirrors it).
Everything here is closed-form over the definition: O(#months + #leap_rules)
per call, NEVER O(years). The deliberately-dumb day-walker lives only in the
test suite as an oracle.

Conventions:
- era/month POSITIONS are 0-based; displayed years and days are 1-based.
- The "axis year" is the calendar's continuous internal year count:
  axis year 1 = year 1 of the first forward era (the epoch year); a backward
  first era occupies axis years 0, -1, -2, ... (its displayed years count
  down: ... 3, 2, 1). Leap rules fire when the AXIS year is divisible by N,
  so they behave across era boundaries.
- to_world_day returns the SHARED-axis day: the calendar-local day count
  from its epoch (year 1, month 1, day 1 of the first forward era = local
  day 0) plus anchor_day_offset. from_world_day inverts that, so
  cross-calendar display is simply from_world_day(other_cal, world_day).
"""

import math
import uuid
from dataclasses import dataclass

from app.core.text import counted


class CalendarDateError(ValueError):
    """Invalid date, unrepresentable world-day, or bad definition."""


# from_world_day seeds a closed-form estimate from the MEAN year length, then
# walks one year per iteration to correct it. The walk length scales with how
# far the calendar's rules can *together* drag a year away from that mean —
# a bound on any single rule's day_delta is not enough, since many rules
# each under the bound can still stack an unbounded total drift — so this
# bounds the SUM of |day_delta| across all leap rules. 10x the base year is
# far beyond any plausible calendar (Gregorian's drift is 1 day in 365) and
# keeps the walk trivial.
MAX_LEAP_DRIFT_RATIO = 10

# Each correction-loop iteration re-sums every rule's day_delta (year_length
# / month_length both loop over cal.leap_rules), so the per-call cost also
# scales with the rule COUNT, independent of drift — bound it too. 100 is far
# beyond any plausible calendar (Gregorian uses 3; the golden fixtures use at
# most 3) and keeps that per-iteration work trivial.
MAX_LEAP_RULES = 100


@dataclass(frozen=True)
class EraDef:
    position: int
    name: str
    abbreviation: str
    year_count: int | None  # None = open-ended (first-backward or last only)
    counts_backward: bool  # valid only at position 0
    id: uuid.UUID | None = None


@dataclass(frozen=True)
class MonthDef:
    position: int
    name: str
    day_count: int
    is_intercalary: bool  # weekday cycle pauses over these
    id: uuid.UUID | None = None


@dataclass(frozen=True)
class LeapRuleDef:
    every_n_years: int  # fires when axis_year % every_n_years == 0
    month_position: int
    day_delta: int  # negative allowed; rules stack additively


@dataclass(frozen=True)
class CalendarDef:
    eras: tuple[EraDef, ...]  # ordered by position
    months: tuple[MonthDef, ...]  # ordered by position
    weekdays: tuple[str, ...]  # week length = len; () = no weekday tracking
    leap_rules: tuple[LeapRuleDef, ...]
    anchor_day_offset: int = 0  # epoch's position on the world's shared axis
    epoch_weekday: int = 0  # weekday index of the epoch day
    id: uuid.UUID | None = None


def _multiples_in(n: int, lo: int, hi: int) -> int:
    """Count of k in [lo, hi] with k % n == 0. Sign-correct: Python's floor
    division makes this exact for negative bounds (0 counts as a multiple)."""
    if hi < lo:
        return 0
    return hi // n - (lo - 1) // n


def base_year_length(cal: CalendarDef) -> int:
    return sum(m.day_count for m in cal.months)


def year_length(cal: CalendarDef, axis_year_: int) -> int:
    return base_year_length(cal) + sum(
        r.day_delta for r in cal.leap_rules if axis_year_ % r.every_n_years == 0
    )


def month_length(cal: CalendarDef, axis_year_: int, month_pos: int) -> int:
    return cal.months[month_pos].day_count + sum(
        r.day_delta
        for r in cal.leap_rules
        if r.month_position == month_pos and axis_year_ % r.every_n_years == 0
    )


def axis_year(cal: CalendarDef, era_pos: int, year: int) -> int:
    era = cal.eras[era_pos]
    if era.counts_backward:
        return 1 - year
    offset = 0
    for e in cal.eras[:era_pos]:
        if not e.counts_backward:
            offset += e.year_count  # interior forward eras are closed (validated)
    return offset + year


def _days_before_axis_year(cal: CalendarDef, axis_year_: int) -> int:
    """Local days from the epoch to the start of an axis year — closed form:
    span x base length + each rule's delta x multiples of N in the span."""
    if axis_year_ >= 1:
        lo, hi, sign = 1, axis_year_ - 1, 1
    else:
        lo, hi, sign = axis_year_, 0, -1
    days = max(0, hi - lo + 1) * base_year_length(cal)
    for r in cal.leap_rules:
        days += r.day_delta * _multiples_in(r.every_n_years, lo, hi)
    return sign * days


def to_world_day(cal: CalendarDef, era_pos: int, year: int, month_pos: int, day: int) -> int:
    ay = axis_year(cal, era_pos, year)
    days = _days_before_axis_year(cal, ay)
    for p in range(month_pos):
        days += month_length(cal, ay, p)
    return days + (day - 1) + cal.anchor_day_offset


def _era_year_from_axis(cal: CalendarDef, ay: int) -> tuple[int, int]:
    first = cal.eras[0]
    if ay <= 0:
        if not first.counts_backward:
            raise CalendarDateError("date precedes the first era")
        year = 1 - ay
        if first.year_count is not None and year > first.year_count:
            raise CalendarDateError("date precedes the first era")
        return 0, year
    offset = 0
    for e in cal.eras:
        if e.counts_backward:
            continue
        if e.year_count is None or ay - offset <= e.year_count:
            return e.position, ay - offset
        offset += e.year_count
    raise CalendarDateError("date exceeds the final era")


def from_world_day(cal: CalendarDef, world_day: int) -> tuple[int, int, int, int]:
    """(era_pos, year, month_pos, day). Closed-form estimate via the exact
    mean year length (lcm-scaled integers), then a correction loop bounded by
    ceil(sum(|delta|) / mean) + 1 steps — independent of |world_day|."""
    local = world_day - cal.anchor_day_offset
    base = base_year_length(cal)
    if cal.leap_rules:
        lcm = math.lcm(*(r.every_n_years for r in cal.leap_rules))
        mean_num = base * lcm + sum(r.day_delta * (lcm // r.every_n_years) for r in cal.leap_rules)
        ay = 1 + (local * lcm) // mean_num
    else:
        ay = 1 + local // base
    while _days_before_axis_year(cal, ay + 1) <= local:
        ay += 1
    while _days_before_axis_year(cal, ay) > local:
        ay -= 1
    doy = local - _days_before_axis_year(cal, ay)
    for m in cal.months:
        ml = month_length(cal, ay, m.position)
        if doy < ml:
            era_pos, year = _era_year_from_axis(cal, ay)
            return era_pos, year, m.position, doy + 1
        doy -= ml
    raise AssertionError("unreachable: day fell past year end")


def _noninter_days_before_axis_year(cal: CalendarDef, axis_year_: int) -> int:
    """Same closed form restricted to non-intercalary months (the weekday
    cycle pauses over intercalary days)."""
    if axis_year_ >= 1:
        lo, hi, sign = 1, axis_year_ - 1, 1
    else:
        lo, hi, sign = axis_year_, 0, -1
    base = sum(m.day_count for m in cal.months if not m.is_intercalary)
    days = max(0, hi - lo + 1) * base
    for r in cal.leap_rules:
        if not cal.months[r.month_position].is_intercalary:
            days += r.day_delta * _multiples_in(r.every_n_years, lo, hi)
    return sign * days


def weekday_of(cal: CalendarDef, world_day: int) -> int | None:
    if not cal.weekdays:
        return None
    era_pos, year, month_pos, day = from_world_day(cal, world_day)
    if cal.months[month_pos].is_intercalary:
        return None
    ay = axis_year(cal, era_pos, year)
    n = _noninter_days_before_axis_year(cal, ay) + (day - 1)
    for p in range(month_pos):
        if not cal.months[p].is_intercalary:
            n += month_length(cal, ay, p)
    return (cal.epoch_weekday + n) % len(cal.weekdays)


def era_position(cal: CalendarDef, era_id: uuid.UUID) -> int:
    for e in cal.eras:
        if e.id == era_id:
            return e.position
    raise CalendarDateError("unknown era")


def earliest_world_day(
    cal: CalendarDef,
    era_pos: int,
    year: int,
    month_pos: int | None = None,
    day: int | None = None,
) -> int:
    """Missing month/day = the earliest moment of the period."""
    return to_world_day(
        cal,
        era_pos,
        year,
        month_pos if month_pos is not None else 0,
        day if day is not None else 1,
    )


def period_bounds(
    cal: CalendarDef,
    era_pos: int,
    year: int,
    month_pos: int | None = None,
    day: int | None = None,
) -> tuple[int, int]:
    """The first and last world day of a date of any precision. A month that
    leap rules leave without days counts as one day: the one it would start on,
    which can be in the next year or after the calendar's last."""
    first = earliest_world_day(cal, era_pos, year, month_pos, day)
    if day is not None:
        return first, first
    ay = axis_year(cal, era_pos, year)
    length = year_length(cal, ay) if month_pos is None else month_length(cal, ay, month_pos)
    return first, first + max(length, 1) - 1


def validate_date(
    cal: CalendarDef,
    era_pos: int,
    year: int,
    month_pos: int | None = None,
    day: int | None = None,
) -> None:
    """Calendar-aware date validation with specific messages (422 payloads).
    Hierarchy (day => month => year => era) is the caller's job (dates.py)."""
    if not 0 <= era_pos < len(cal.eras):
        raise CalendarDateError("unknown era")
    era = cal.eras[era_pos]
    if year < 1:
        raise CalendarDateError("year must be 1 or greater")
    if era.year_count is not None and year > era.year_count:
        raise CalendarDateError(f"{era.name} has only {counted(era.year_count, 'year', 'years')}")
    if month_pos is None:
        return
    if not 0 <= month_pos < len(cal.months):
        raise CalendarDateError("unknown month")
    if day is None:
        return
    ml = month_length(cal, axis_year(cal, era_pos, year), month_pos)
    if not 1 <= day <= ml:
        raise CalendarDateError(
            f"{cal.months[month_pos].name} has {counted(ml, 'day', 'days')} in that year"
        )


def validate_definition(cal: CalendarDef) -> None:
    """Structural rules for a whole definition (422 on create/update)."""
    if not cal.eras:
        raise CalendarDateError("a calendar needs at least one era")
    if not cal.months:
        raise CalendarDateError("a calendar needs at least one month")
    last = len(cal.eras) - 1
    for i, era in enumerate(cal.eras):
        if era.counts_backward and i != 0:
            raise CalendarDateError("only the first era may count backward")
        if era.year_count is None:
            if not (i == last or (i == 0 and era.counts_backward)):
                raise CalendarDateError(
                    f"{era.name}: only the first (backward) and last eras may be open-ended"
                )
        elif era.year_count < 1:
            raise CalendarDateError(f"{era.name}: year count must be at least 1")
    if all(e.counts_backward for e in cal.eras):
        raise CalendarDateError("a calendar needs at least one forward era")
    for m in cal.months:
        if m.day_count < 1:
            raise CalendarDateError(f"{m.name}: months need at least 1 day")
    base = base_year_length(cal)
    if len(cal.leap_rules) > MAX_LEAP_RULES:
        raise CalendarDateError("too many leap rules")
    for r in cal.leap_rules:
        if r.every_n_years < 1:
            raise CalendarDateError("leap rules need every_n_years of at least 1")
        if not 0 <= r.month_position < len(cal.months):
            raise CalendarDateError("leap rule references an unknown month")
    # Bound the SUM of |day_delta|, not any one rule: many rules each under
    # the bound can still stack an unbounded — and unboundedly slow — drift.
    if sum(abs(r.day_delta) for r in cal.leap_rules) > base * MAX_LEAP_DRIFT_RATIO:
        raise CalendarDateError(
            "total leap drift across all leap rules is too large for the calendar's year length"
        )
    # Conservative guard: even if every shrinking rule fired together without
    # any growing rule, no month may go below zero days and no year below one.
    for m in cal.months:
        floor_len = m.day_count + sum(
            min(0, r.day_delta) for r in cal.leap_rules if r.month_position == m.position
        )
        if floor_len < 0:
            raise CalendarDateError(f"leap rules could shrink {m.name} below zero days")
    min_year = base + sum(min(0, r.day_delta) for r in cal.leap_rules)
    if min_year < 1:
        raise CalendarDateError("leap rules could shrink the year below one day")
    if cal.weekdays:
        if not 0 <= cal.epoch_weekday < len(cal.weekdays):
            raise CalendarDateError("epoch weekday is out of range")
    elif cal.epoch_weekday != 0:
        raise CalendarDateError("epoch weekday is out of range")
