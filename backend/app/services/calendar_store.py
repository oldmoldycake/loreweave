"""ORM <-> engine bridge: load frozen CalendarDefs, and seed the default
"Simple Reckoning" calendar every world starts with (the migration inlines
its own copy of the same definition — migrations never import app code)."""
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Calendar,
    CalendarEra,
    CalendarMonth,
    CalendarWeekday,
)
from app.services.calendars import CalendarDef, EraDef, LeapRuleDef, MonthDef

SIMPLE_RECKONING_NAME = "Simple Reckoning"
SIMPLE_WEEKDAYS = (
    "Firstday", "Secondday", "Thirdday", "Fourthday",
    "Fifthday", "Sixthday", "Seventhday",
)


def load_def(cal: Calendar) -> CalendarDef:
    """Snapshot an ORM calendar (children selectin-loaded) into the frozen
    engine form. Positions come from the rows; children are position-ordered
    by their relationships."""
    pos_by_month_id = {m.id: m.position for m in cal.months}
    return CalendarDef(
        id=cal.id,
        anchor_day_offset=cal.anchor_day_offset,
        epoch_weekday=cal.epoch_weekday,
        eras=tuple(
            EraDef(
                position=e.position, name=e.name, abbreviation=e.abbreviation,
                year_count=e.year_count, counts_backward=e.counts_backward,
                id=e.id,
            )
            for e in cal.eras
        ),
        months=tuple(
            MonthDef(
                position=m.position, name=m.name, day_count=m.day_count,
                is_intercalary=m.is_intercalary, id=m.id,
            )
            for m in cal.months
        ),
        weekdays=tuple(w.name for w in cal.weekdays),
        leap_rules=tuple(
            LeapRuleDef(
                every_n_years=r.every_n_years,
                month_position=pos_by_month_id[r.month_id],
                day_delta=r.day_delta,
            )
            for r in cal.leap_rules
        ),
    )


async def get_active_calendar(db: AsyncSession, world_id: uuid.UUID) -> Calendar:
    cal = await db.scalar(
        select(Calendar).where(Calendar.world_id == world_id, Calendar.is_active)
    )
    if cal is None:  # invariant: migration + create_world guarantee one
        raise RuntimeError(f"world {world_id} has no active calendar")
    return cal


async def get_active_calendar_def(
    db: AsyncSession, world_id: uuid.UUID
) -> CalendarDef:
    return load_def(await get_active_calendar(db, world_id))


def create_default_calendar(db: AsyncSession, world_id: uuid.UUID) -> Calendar:
    """Simple Reckoning: 12 uniform 31-day months, BE/CE open eras, 7
    weekdays, no leap rules. Uniform months mean every v1.0-style date is
    valid and tuple ordering equals world-day ordering."""
    cal = Calendar(
        world_id=world_id,
        name=SIMPLE_RECKONING_NAME,
        description=(
            "Twelve uniform months of 31 days. The default reckoning — "
            "replace it with your world's own calendar in settings."
        ),
        is_active=True,
        eras=[
            CalendarEra(
                position=0, name="Before Epoch", abbreviation="BE",
                year_count=None, counts_backward=True,
            ),
            CalendarEra(
                position=1, name="Common Epoch", abbreviation="CE",
                year_count=None, counts_backward=False,
            ),
        ],
        months=[
            CalendarMonth(
                position=i, name=f"Month {i + 1}", day_count=31,
                is_intercalary=False,
            )
            for i in range(12)
        ],
        weekdays=[
            CalendarWeekday(position=i, name=n)
            for i, n in enumerate(SIMPLE_WEEKDAYS)
        ],
    )
    db.add(cal)
    return cal
