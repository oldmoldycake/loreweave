"""ORM <-> engine bridge: load frozen CalendarDefs, and seed the default
"Simple Reckoning" calendar every world starts with (the migration inlines
its own copy of the same definition — migrations never import app code)."""

import contextlib
import uuid

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only

from app.models import (
    Calendar,
    CalendarEra,
    CalendarLeapRule,
    CalendarMonth,
    CalendarWeekday,
    Entity,
    EntityVersion,
    MapFeature,
    Relationship,
    WorldMap,
)
from app.services import calendars as engine
from app.services import dates as dates_svc
from app.services.calendars import CalendarDef, EraDef, LeapRuleDef, MonthDef

SIMPLE_RECKONING_NAME = "Simple Reckoning"
SIMPLE_WEEKDAYS = (
    "Firstday",
    "Secondday",
    "Thirdday",
    "Fourthday",
    "Fifthday",
    "Sixthday",
    "Seventhday",
)


def _leap_rule_sort_key(r, pos_by_month_id: dict) -> tuple:
    """Canonical order for leap rules — mirrors app/api/calendars.py's
    calendar_out(). CalendarLeapRule has no position column and its
    relationship orders by (random) UUID id, so a fresh load can return
    rules in a different order than they were written in. Sort by semantic
    content (month position, every_n_years, day_delta) with the row id only
    as a final tiebreaker, so CalendarDef.leap_rules order always matches
    what the API serializes — order doesn't affect the engine math (rules
    sum), but a stable order matters for the TS twin's fixtures/diffing."""
    return (
        pos_by_month_id[r.month_id],
        r.every_n_years,
        r.day_delta,
        str(r.id),
    )


def load_def(cal: Calendar) -> CalendarDef:
    """Snapshot an ORM calendar (children selectin-loaded) into the frozen
    engine form. Positions come from the rows; children are position-ordered
    by their relationships (leap rules by the canonical semantic sort —
    see _leap_rule_sort_key)."""
    pos_by_month_id = {m.id: m.position for m in cal.months}
    leap_rules = sorted(cal.leap_rules, key=lambda r: _leap_rule_sort_key(r, pos_by_month_id))
    return CalendarDef(
        id=cal.id,
        anchor_day_offset=cal.anchor_day_offset,
        epoch_weekday=cal.epoch_weekday,
        eras=tuple(
            EraDef(
                position=e.position,
                name=e.name,
                abbreviation=e.abbreviation,
                year_count=e.year_count,
                counts_backward=e.counts_backward,
                id=e.id,
            )
            for e in cal.eras
        ),
        months=tuple(
            MonthDef(
                position=m.position,
                name=m.name,
                day_count=m.day_count,
                is_intercalary=m.is_intercalary,
                id=m.id,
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
            for r in leap_rules
        ),
    )


async def get_active_calendar(db: AsyncSession, world_id: uuid.UUID) -> Calendar:
    """invariant: migration + create_world guarantee one active calendar per
    world — but a v1.0-code pod can create a world AFTER a Helm rolling
    upgrade's migrate Job (post-install/pre-upgrade) has already taken its
    default-calendar snapshot, leaving that world with none. Self-heal by
    seeding Simple Reckoning on first touch instead of permanently 500ing
    every dated operation for that world.

    Race-safe: if two requests self-heal concurrently, the partial unique
    index (one active calendar per world) rejects the loser's flush. That
    IntegrityError is absorbed in a SAVEPOINT (mirrors the ON CONFLICT
    DO NOTHING pattern in tags.py, but the insert here carries cascaded
    child rows so there is no single statement to attach ON CONFLICT to) —
    the caller's outer transaction is never poisoned, and the loser just
    re-selects and returns the winner's calendar.

    Commits the healed row itself (the one deliberate exception to "callers
    own the transaction" in this module): many callers here are read-only
    GET handlers that never commit at all, so without an explicit commit the
    heal would evaporate at request end and every future request would keep
    re-discovering the same gap instead of it actually getting fixed. Safe
    to commit early — this is always the first DB write in a request, before
    a caller stages anything else in the session."""
    cal = await db.scalar(select(Calendar).where(Calendar.world_id == world_id, Calendar.is_active))
    if cal is not None:
        return cal
    try:
        async with db.begin_nested():
            cal = create_default_calendar(db, world_id)
            await db.flush()
    except IntegrityError:
        cal = await db.scalar(
            select(Calendar).where(Calendar.world_id == world_id, Calendar.is_active)
        )
        if cal is None:  # genuinely impossible: heal raced but no winner
            raise RuntimeError(f"world {world_id} has no active calendar after self-heal") from None
    else:
        await db.commit()
    return cal


async def get_active_calendar_def(db: AsyncSession, world_id: uuid.UUID) -> CalendarDef:
    return load_def(await get_active_calendar(db, world_id))


async def require_valid_dates(db: AsyncSession, world_id: uuid.UUID, dates: dict) -> None:
    """Raises HTTPException 422 unless `dates` (all of DATE_FIELDS) is a range
    that exists in the world's active calendar."""
    cal = await get_active_calendar_def(db, world_id)
    error = dates_svc.validate_dates(cal, dates)
    if error is None and not dates_svc.date_range_is_valid(cal, dates):
        error = "End date precedes start date"
    if error is not None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, error)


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
        # leap_rules=[] seeds the collection explicitly: this object is
        # constructed, not queried, so the `lazy="selectin"` eager strategy
        # never gets a chance to attach it. An untouched collection on a
        # freshly-flushed (persistent) object falls back to an implicit
        # lazy load on first access, which the async driver can't run
        # outside a greenlet — see app/api/calendars.py's create_calendar
        # for the same guard on the other construction site.
        leap_rules=[],
        eras=[
            CalendarEra(
                position=0,
                name="Before Epoch",
                abbreviation="BE",
                year_count=None,
                counts_backward=True,
            ),
            CalendarEra(
                position=1,
                name="Common Epoch",
                abbreviation="CE",
                year_count=None,
                counts_backward=False,
            ),
        ],
        months=[
            CalendarMonth(
                position=i,
                name=f"Month {i + 1}",
                day_count=31,
                is_intercalary=False,
            )
            for i in range(12)
        ],
        weekdays=[CalendarWeekday(position=i, name=n) for i, n in enumerate(SIMPLE_WEEKDAYS)],
    )
    db.add(cal)
    return cal


class BreakingEditError(Exception):
    """A calendar edit or activation would strand stored dates."""

    def __init__(self, count: int) -> None:
        self.count = count
        super().__init__(str(count))


def build_candidate_def(cal: Calendar, payload) -> CalendarDef:
    """Engine-form candidate from a wholesale CalendarPayload. Kept eras
    carry their existing ids; new eras mint fresh ones (also used as the
    inserted row ids so stored-date FKs line up)."""
    return CalendarDef(
        id=cal.id,
        anchor_day_offset=payload.anchor_day_offset,
        epoch_weekday=payload.epoch_weekday,
        eras=tuple(
            EraDef(
                position=i,
                name=e.name,
                abbreviation=e.abbreviation,
                year_count=e.year_count,
                counts_backward=e.counts_backward,
                id=e.id or uuid.uuid4(),
            )
            for i, e in enumerate(payload.eras)
        ),
        months=tuple(
            MonthDef(
                position=i,
                name=m.name,
                day_count=m.day_count,
                is_intercalary=m.is_intercalary,
            )
            for i, m in enumerate(payload.months)
        ),
        weekdays=tuple(payload.weekdays),
        leap_rules=tuple(
            LeapRuleDef(
                every_n_years=r.every_n_years,
                month_position=r.month_index,
                day_delta=r.day_delta,
            )
            for r in payload.leap_rules
        ),
    )


# Every model carrying the eight-column date seam from app/services/dates.py.
# A model added here without also being reachable by dated_rows_stmt below
# would silently count zero — and its ON DELETE RESTRICT era FK would then
# surface as a 500 instead of the 409 this guard exists to raise.
DATED_MODELS: tuple[type, ...] = (Entity, Relationship, MapFeature)


def dated_rows_stmt(model: type, world_id: uuid.UUID):
    """Rows of `model` in this world with at least one date side set.

    Entity and Relationship are world-scoped and filter directly. MapFeature is
    MAP-scoped — it has no world_id — so it reaches its world through `maps`.
    One builder, used by both the 409 affected-count guard and the activation
    converter, so the two can't drift apart."""
    stmt = select(model).where((model.start_era_id.is_not(None)) | (model.end_era_id.is_not(None)))
    if model is MapFeature:
        return stmt.join(WorldMap, WorldMap.id == MapFeature.map_id).where(
            WorldMap.world_id == world_id
        )
    return stmt.where(model.world_id == world_id)


async def count_invalid_dates(db: AsyncSession, world_id: uuid.UUID, candidate: CalendarDef) -> int:
    """How many stored date SIDES would be invalid under the candidate
    definition (deleted era, out-of-range year, missing month, day past the
    leap-adjusted month length). O(dated rows) — fine at world scale."""
    count = 0
    for model in DATED_MODELS:
        rows = await db.scalars(dated_rows_stmt(model, world_id))
        for row in rows:
            for side in ("start", "end"):
                era_id = getattr(row, f"{side}_era_id")
                if era_id is None:
                    continue
                month = getattr(row, f"{side}_month")
                try:
                    engine.validate_date(
                        candidate,
                        engine.era_position(candidate, era_id),
                        getattr(row, f"{side}_year"),
                        month - 1 if month is not None else None,
                        getattr(row, f"{side}_day"),
                    )
                except engine.CalendarDateError:
                    count += 1
    return count


async def replace_definition(db: AsyncSession, cal: Calendar, payload) -> None:
    """Wholesale nested replace in one transaction (caller commits).

    Eras are diffed by id and updated IN PLACE — naive delete-and-recreate
    would trip the ON DELETE RESTRICT backstop on referenced eras even for
    legal edits. Months/weekdays/rules are recreated (nothing references
    them; stored dates address months by NUMBER). Raises CalendarDateError
    (422) on a bad definition or unknown era id, BreakingEditError (409)
    when editing the active calendar would strand stored dates.
    """
    existing_ids = {e.id for e in cal.eras}
    for era in payload.eras:
        if era.id is not None and era.id not in existing_ids:
            raise engine.CalendarDateError("unknown era id")
    candidate = build_candidate_def(cal, payload)
    engine.validate_definition(candidate)
    if cal.is_active:
        invalid = await count_invalid_dates(db, cal.world_id, candidate)
        if invalid:
            raise BreakingEditError(invalid)

    cal.name = payload.name
    cal.description = payload.description
    cal.anchor_day_offset = payload.anchor_day_offset
    cal.epoch_weekday = payload.epoch_weekday

    # Children out first: the (calendar_id, position) unique constraints are
    # not deferred, so deletes must flush before replacement inserts, and
    # kept eras park on offset positions before taking their final ones.
    cal.leap_rules.clear()
    cal.months.clear()
    cal.weekdays.clear()
    by_id = {e.id: e for e in cal.eras}
    keep_ids = {spec.id for spec in candidate.eras}
    for row in [e for e in cal.eras if e.id not in keep_ids]:
        cal.eras.remove(row)  # delete-orphan; RESTRICT backstops references
    for row in cal.eras:
        row.position += 1000
    await db.flush()

    for spec in candidate.eras:
        row = by_id.get(spec.id)
        if row is None:
            cal.eras.append(
                CalendarEra(
                    id=spec.id,
                    position=spec.position,
                    name=spec.name,
                    abbreviation=spec.abbreviation,
                    year_count=spec.year_count,
                    counts_backward=spec.counts_backward,
                )
            )
        else:
            row.position = spec.position
            row.name = spec.name
            row.abbreviation = spec.abbreviation
            row.year_count = spec.year_count
            row.counts_backward = spec.counts_backward
    month_rows = [
        CalendarMonth(
            position=i,
            name=m.name,
            day_count=m.day_count,
            is_intercalary=m.is_intercalary,
        )
        for i, m in enumerate(payload.months)
    ]
    cal.months.extend(month_rows)
    cal.weekdays.extend(CalendarWeekday(position=i, name=n) for i, n in enumerate(payload.weekdays))
    await db.flush()
    cal.leap_rules.extend(
        CalendarLeapRule(
            every_n_years=r.every_n_years,
            month_id=month_rows[r.month_index].id,
            day_delta=r.day_delta,
        )
        for r in payload.leap_rules
    )
    await db.flush()


async def activate_with_conversion(db: AsyncSession, world_id: uuid.UUID, target: Calendar) -> int:
    """Switch the storage calendar, bulk-converting every stored date
    through the shared day-axis in one transaction (caller commits).
    Partial dates convert via their earliest moment and KEEP their
    precision (a year-only date stays year-only). Returns the number of
    converted date sides; raises BreakingEditError with the count of
    unrepresentable dates (caller rolls back).

    The dates in old versions of entities are converted along, but don't count
    and don't stop it: one that can't be converted stays as it is."""
    source = await get_active_calendar(db, world_id)
    if source.id == target.id:
        return 0
    src, dst = load_def(source), load_def(target)
    era_id_at = {e.position: e.id for e in dst.eras}

    def convert(row, side: str) -> None:
        month = getattr(row, f"{side}_month")
        day = getattr(row, f"{side}_day")
        date = (
            engine.era_position(src, getattr(row, f"{side}_era_id")),
            getattr(row, f"{side}_year"),
            month - 1 if month is not None else None,
            day,
        )
        engine.validate_date(src, *date)  # an old version's may not be anymore
        world_day = engine.earliest_world_day(src, *date)
        era_pos, new_year, new_month_pos, new_day = engine.from_world_day(dst, world_day)
        setattr(row, f"{side}_era_id", era_id_at[era_pos])
        setattr(row, f"{side}_year", new_year)
        setattr(row, f"{side}_month", new_month_pos + 1 if month is not None else None)
        setattr(row, f"{side}_day", new_day if day is not None else None)

    converted = 0
    failures = 0
    for model in DATED_MODELS:
        rows = await db.scalars(dated_rows_stmt(model, world_id))
        for row in rows:
            for side in ("start", "end"):
                if getattr(row, f"{side}_era_id") is None:
                    continue
                try:
                    convert(row, side)
                    converted += 1
                except engine.CalendarDateError:
                    failures += 1
    if failures:
        raise BreakingEditError(failures)
    era_ids = {e.id for e in src.eras}
    versions = await db.scalars(
        select(EntityVersion)
        .options(load_only(*(getattr(EntityVersion, name) for name in dates_svc.DATE_FIELDS)))
        .where(EntityVersion.start_era_id.in_(era_ids) | EntityVersion.end_era_id.in_(era_ids))
    )
    for version in versions:
        for side in ("start", "end"):
            if getattr(version, f"{side}_era_id") in era_ids:
                with contextlib.suppress(engine.CalendarDateError):
                    convert(version, side)
    source.is_active = False
    await db.flush()  # the partial unique index frees before target claims it
    target.is_active = True
    return converted
