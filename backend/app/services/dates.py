"""Simple Earth-like in-world dates — the single seam v1.5 swaps out.

v1.0 stores dates as six nullable ints (start/end x year/month/day) on both
entities and relationships. Every consumer routes ordering and range
comparison through this module so v1.5 can replace tuple ordering with a
calendar-aware absolute-day-index conversion in exactly one place.
"""

DATE_FIELDS = (
    "start_year", "start_month", "start_day", "end_year", "end_month", "end_day",
)


def start_sort_key(
    year: int | None, month: int | None, day: int | None
) -> tuple[int, int, int, int]:
    """(nulls_last, year, month, day). Undated items sort after every dated
    one; missing month/day sort as the earliest moment of their period
    (before month 1 / day 1 — deliberate: 'the 500s' precedes 'Jan 500')."""
    if year is None:
        return (1, 0, 0, 0)
    return (0, year, month or 0, day or 0)


def date_range_is_valid(dates: dict[str, int | None]) -> bool:
    """End must not precede start; comparable only when both years are set.
    Missing month/day sort as the earliest moment of their period."""
    if dates["start_year"] is None or dates["end_year"] is None:
        return True
    start = (dates["start_year"], dates["start_month"] or 0, dates["start_day"] or 0)
    end = (dates["end_year"], dates["end_month"] or 0, dates["end_day"] or 0)
    return end >= start
