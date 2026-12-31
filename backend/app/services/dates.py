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
"""

import uuid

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
    sort after every dated one. Callers guarantee stored dates are valid
    (service validation + breaking-edit blocking), so era_id resolves."""
    if year is None or era_id is None:
        return (1, 0, 0, 0)
    world_day = engine.earliest_world_day(
        cal,
        engine.era_position(cal, _as_uuid(era_id)),
        year,
        month - 1 if month is not None else None,
        day,
    )
    return (0, world_day, month or 0, day or 0)


def start_order(cal: CalendarDef, model) -> list[ColumnElement[int]]:
    """start_sort_key as ORDER BY expressions over `model`'s start columns,
    all ascending and never null: era position, year (negated where years
    count backward), month or 0, day or 0. Rows without a year or an era tie
    after every dated one; so do rows whose era isn't one of `cal`'s, for
    which start_sort_key raises.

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


def date_range_is_valid(cal: CalendarDef, dates: dict) -> bool:
    """End must not precede start; comparable only when both years are set.
    Compares full sort keys so v1.0's precision rule holds (a year-only end
    precedes a fully-specified start at the same moment)."""
    if dates["start_year"] is None or dates["end_year"] is None:
        return True
    start = start_sort_key(
        cal,
        dates["start_era_id"],
        dates["start_year"],
        dates["start_month"],
        dates["start_day"],
    )
    end = start_sort_key(
        cal,
        dates["end_era_id"],
        dates["end_year"],
        dates["end_month"],
        dates["end_day"],
    )
    return end >= start
