"""Calendar-aware in-world dates — the seam v1.0 was built to swap.

Dates are stored in the world's single ACTIVE calendar as
(era_id FK, year, month, day) per side, all nullable, hierarchical:
day => month => year => era, and era requires year (an era-only date has no
place on the day-axis). Stored year/month/day are 1-based; the engine's
era/month positions are 0-based — THIS module owns that conversion.

Ordering: dated key (0, earliest_world_day, month or 0, day or 0) — partials
sort as the earliest moment of their period but strictly before more
specific same-moment dates (v1.0 contract); undated is (1, 0, 0, 0). The
database orders by start_order, the same order apart from one rare case.
Ranges are checked by whole periods instead, not by this key
(date_range_is_valid).
"""

import uuid
from collections.abc import Callable

from sqlalchemy import ColumnElement, and_, case, func

from app.services import calendars as engine
from app.services.calendars import CalendarDef

DATE_FIELDS = (
    "start_era_id",
    "start_year",
    "start_month",
    "start_day",
    "end_era_id",
    "end_year",
    "end_month",
    "end_day",
)

_SIDES = ("start", "end")

# Stored year columns are int4 (see the entity_dates migration). validate_date
# only bounds years against a CLOSED era's year_count, so on an open-ended era
# nothing else stops an out-of-range value reaching the INSERT.
MAX_STORED_YEAR = 2_147_483_647


def completeness_error(dates: dict) -> str | None:
    for side in _SIDES:
        era = dates.get(f"{side}_era_id")
        year = dates.get(f"{side}_year")
        month = dates.get(f"{side}_month")
        day = dates.get(f"{side}_day")
        if day is not None and month is None:
            return f"{side} day requires a {side} month"
        if month is not None and year is None:
            return f"{side} month requires a {side} year"
        if year is not None and era is None:
            return f"{side} year requires a {side} era"
        if era is not None and year is None:
            return f"{side} era requires a {side} year"
    return None


def validate_dates(cal: CalendarDef, dates: dict) -> str | None:
    """Completeness + calendar validity. None = valid; else the 422 detail."""
    err = completeness_error(dates)
    if err is not None:
        return err
    for side in _SIDES:
        era_id = dates.get(f"{side}_era_id")
        if era_id is None:
            continue
        month = dates.get(f"{side}_month")
        try:
            engine.validate_date(
                cal,
                engine.era_position(cal, _as_uuid(era_id)),
                dates[f"{side}_year"],
                month - 1 if month is not None else None,
                dates.get(f"{side}_day"),
            )
        except engine.CalendarDateError as exc:
            return f"{side} date: {exc}"
    return None


def _as_uuid(value: uuid.UUID | str) -> uuid.UUID:
    return value if isinstance(value, uuid.UUID) else uuid.UUID(value)


def start_sort_key(
    cal: CalendarDef,
    era_id: uuid.UUID | str | None,
    year: int | None,
    month: int | None,
    day: int | None,
) -> tuple[int, int, int, int]:
    """(nulls_last, earliest_world_day, month or 0, day or 0). Undated items
    sort after every dated one. So does a date in an era that isn't one of
    `cal`'s, as there's no telling when that was."""
    if year is None or era_id is None:
        return (1, 0, 0, 0)
    try:
        era_pos = engine.era_position(cal, _as_uuid(era_id))
    except engine.CalendarDateError:
        return (1, 0, 0, 0)
    world_day = engine.earliest_world_day(
        cal,
        era_pos,
        year,
        month - 1 if month is not None else None,
        day,
    )
    return (0, world_day, month or 0, day or 0)


def start_order(cal: CalendarDef, model) -> list[ColumnElement[int]]:
    """start_sort_key as ORDER BY expressions over `model`'s start columns,
    all ascending and never null: era position, year (negated where years
    count backward), month or 0, day or 0. Rows without a year or an era tie
    after every dated one; so do rows whose era isn't one of `cal`'s.

    One difference: when a month and all after it have no days in some year
    (leap rules can do that), start_sort_key puts "that month", without a day,
    among the first dates of the next year, and this leaves it in its own.
    It doesn't matter, as the frontend sorts what it gets by its twin of
    start_sort_key: this order only decides which items it gets. Matching it
    would take a third copy of the calendar math."""
    dated = and_(
        model.start_year.is_not(None), model.start_era_id.in_([era.id for era in cal.eras])
    )

    def by_era(values: dict) -> ColumnElement[int]:
        return case(values, value=model.start_era_id)

    position = by_era({era.id: era.position for era in cal.eras})
    direction = by_era({era.id: -1 if era.counts_backward else 1 for era in cal.eras})
    return [
        case((dated, position), else_=len(cal.eras)),
        case((dated, direction * model.start_year), else_=0),
        case((dated, func.coalesce(model.start_month, 0)), else_=0),
        case((dated, func.coalesce(model.start_day, 0)), else_=0),
    ]


def _period_bounds(cal: CalendarDef, dates: dict, side: str) -> tuple[int, int]:
    month = dates[f"{side}_month"]
    return engine.period_bounds(
        cal,
        engine.era_position(cal, _as_uuid(dates[f"{side}_era_id"])),
        dates[f"{side}_year"],
        month - 1 if month is not None else None,
        dates[f"{side}_day"],
    )


def date_range_is_valid(cal: CalendarDef, dates: dict) -> bool:
    """Whether the end's last day isn't before the start's first. A date without
    a day or month means some time in that period, so May 1000 to 1000 is a
    range, and 1000 to 999 isn't. Without an era and a year on both sides
    there's nothing to compare. The sides themselves must be valid
    (validate_dates)."""
    return _is_range(cal, cal, dates)


def _is_range(start_cal: CalendarDef, end_cal: CalendarDef, dates: dict) -> bool:
    """date_range_is_valid for sides that are each in a calendar of their own:
    all calendars count the same days."""
    if any(dates[f"{side}_{part}"] is None for side in _SIDES for part in ("era_id", "year")):
        return True
    first_day, _ = _period_bounds(start_cal, dates, "start")
    _, last_day = _period_bounds(end_cal, dates, "end")
    return last_day >= first_day


def validate_range(cal: CalendarDef, dates: dict) -> str | None:
    """validate_dates, and then the order of the two sides."""
    error = validate_dates(cal, dates)
    if error is None and not date_range_is_valid(cal, dates):
        error = "End date precedes start date"
    return error


# Which day to go by, given the first and the last.
_PickDay = Callable[[int, int], int]


def _middle(source: CalendarDef, target: CalendarDef) -> _PickDay:
    later_one = source.id > target.id
    return lambda first_day, last_day: (first_day + last_day + later_one) // 2


def convert_dates(source: CalendarDef, target: CalendarDef, dates: dict) -> tuple[dict, int]:
    """The dates, which are in `source`, in `target`, and how many of the two
    sides have no place there. Those stay as they are. So does a side that
    is in `target` already, but that's the place it should have.

    A year becomes a year, and a month a month: the one its middle day is in,
    so that switching there and back gives the same one. By its first day it
    would end up earlier, and again each time. Where the years or months of the
    two calendars don't pair up, as some are longer, one may still become its
    neighbour, but it doesn't go on moving.

    An even number of days has two in the middle. One way it's the earlier of
    them, the other way the later. If it were the earlier both ways, a year
    would go back by one each time we switch there and back between calendars
    whose years start half a year apart. It doesn't matter which way gets which,
    as long as that's always the same, so the calendars' ids decide. They have
    the same order as strings, which the frontend compares (fmtConvertedStart).

    The middle can invert a range, like the last day of 919 to 919. Its start
    then goes by its first day and its end by its last, which can't."""
    target_eras = {era.id for era in target.eras}
    eras = [dates[f"{side}_era_id"] for side in _SIDES]
    start_cal, end_cal = (target if era in target_eras else source for era in eras)

    def convert(start_day: _PickDay, end_day: _PickDay) -> tuple[dict, int]:
        converted, impossible = dict(dates), 0
        for side, era, pick_day in zip(_SIDES, eras, (start_day, end_day), strict=True):
            if era is None or era in target_eras:
                continue
            try:
                converted |= _convert_side(source, target, dates, side, pick_day)
            except engine.CalendarDateError:
                impossible += 1
        return converted, impossible

    middle = _middle(source, target)
    converted, impossible = convert(middle, middle)
    if (
        not impossible
        and validate_dates(target, converted) is None  # one that was there may be wrong
        and not date_range_is_valid(target, converted)
        and _is_range(start_cal, end_cal, dates)  # otherwise it was inverted already
    ):
        return convert(min, max)
    return converted, impossible


def _convert_side(
    source: CalendarDef, target: CalendarDef, dates: dict, side: str, pick_day: _PickDay
) -> dict:
    month, day = dates[f"{side}_month"], dates[f"{side}_day"]
    engine.validate_date(
        source,
        engine.era_position(source, _as_uuid(dates[f"{side}_era_id"])),
        dates[f"{side}_year"],
        month - 1 if month is not None else None,
        day,
    )
    era_pos, new_year, new_month_pos, new_day = engine.from_world_day(
        target, pick_day(*_period_bounds(source, dates, side))
    )
    if new_year > MAX_STORED_YEAR:
        raise engine.CalendarDateError("year is too large")
    return {
        f"{side}_era_id": target.eras[era_pos].id,
        f"{side}_year": new_year,
        f"{side}_month": new_month_pos + 1 if month is not None else None,
        f"{side}_day": new_day if day is not None else None,
    }
