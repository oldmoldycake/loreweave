"""Calendars in the database. Loads them as the frozen CalendarDefs of the
engine, keeps them as they are while dates are checked and saved, and edits or
switches them, which takes the stored dates along.

Also seeds the default "Simple Reckoning" calendar every world starts with (the
migration inlines its own copy of the same definition — migrations never import
app code)."""

import uuid
from collections.abc import Iterable, Mapping
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import Integer, and_, case, literal, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only
from sqlalchemy.orm.attributes import flag_modified

from app.deps import require_world_access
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
    User,
    WorldMap,
)
from app.services import calendars as engine
from app.services import dates as dates_svc
from app.services import worlds  # as a module: it imports this one too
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
    a caller stages anything else in the session. It lets go of the caller's
    locks, though: see lock_calendars."""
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


async def lock_calendars(
    db: AsyncSession, world_id: uuid.UUID, user: User, *, changing: bool = False
) -> Calendar:
    """Keeps the world's calendars as they are until the caller commits, and
    returns the active one. Pass `changing` to edit, switch or delete one.

    Call it first. What was loaded before it may have changed during the wait,
    and the world is always locked before what's in it (lock_world). The world
    may be gone by then, or the user's access to it, so that is checked again,
    with the same answers: owners change calendars, editors save dates."""
    check_access = require_world_access("owner" if changing else "editor")
    while True:
        await worlds.lock_world(db, world_id, dated=not changing, in_turn=changing)
        await check_access(world_id, user, db)
        cal = await db.scalar(
            select(Calendar)
            .where(Calendar.world_id == world_id, Calendar.is_active)
            .execution_options(populate_existing=True)
        )
        if cal is not None:
            return cal
        await get_active_calendar(db, world_id)  # makes one and commits: lock again


async def lock_for_dates(
    db: AsyncSession, world_id: uuid.UUID, user: User, changes: Iterable[str]
) -> CalendarDef | None:
    """What require_valid_dates needs, if one of the DATE_FIELDS is among the
    fields to save. Otherwise None, and nothing is locked. Call it before
    loading what they're saved on (lock_calendars)."""
    if set(dates_svc.DATE_FIELDS).isdisjoint(changes):
        return None
    return load_def(await lock_calendars(db, world_id, user))


def require_valid_dates(
    cal: CalendarDef | None,
    changes: Mapping[str, Any],
    row: Entity | Relationship | MapFeature | None = None,
) -> None:
    """Raises HTTPException 422 unless the dates in `changes`, with those that
    `row` has for the rest, are a range that exists in `cal`. That's what
    lock_for_dates returned: without dates to save there's nothing to check."""
    if cal is None:
        return
    dates = {f: changes.get(f, getattr(row, f, None)) for f in dates_svc.DATE_FIELDS}
    error = dates_svc.validate_range(cal, dates)
    eras = {None, *(era.id for era in cal.eras)}
    for side in ("end", "start"):
        # From a page that was opened before the calendars were switched, most
        # likely. "Unknown era" wouldn't say what to do about it.
        if dates[f"{side}_era_id"] not in eras:
            error = f"The world's calendar has changed — choose the {side} date again"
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
    """A calendar edit or activation would strand `dates` stored date sides, or
    an edit would put the end of `ranges` others before their start."""

    def __init__(self, dates: int, ranges: int = 0) -> None:
        self.dates = dates
        self.ranges = ranges
        super().__init__(f"{dates} dates, {ranges} ranges")


def build_candidate_def(cal: Calendar, payload) -> CalendarDef:
    """Engine-form candidate from a wholesale CalendarPayload. Kept eras and
    months carry their existing ids; new ones mint fresh ones (also used as the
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
                id=m.id or uuid.uuid4(),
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


def _dates_of(row: Entity | Relationship | MapFeature | EntityVersion) -> dict[str, Any]:
    return {f: getattr(row, f) for f in dates_svc.DATE_FIELDS}


def _has_date(cal: CalendarDef, dates: Mapping[str, Any], side: str) -> bool:
    """Whether the `start` or `end` in `dates` is a valid date of `cal`, or
    there is none."""
    one_side = {field: value for field, value in dates.items() if field.startswith(side)}
    return dates_svc.validate_dates(cal, one_side) is None


def _new_month_numbers(current: CalendarDef, candidate: CalendarDef) -> dict[int, int]:
    """The numbers that stored dates have for the months of `current`, and the
    ones they need in `candidate`. A month that isn't there anymore has none."""
    new = {m.id: m.position + 1 for m in candidate.months}
    return {m.position + 1: new[m.id] for m in current.months if m.id in new}


async def count_invalid_dates(
    db: AsyncSession, world_id: uuid.UUID, current: CalendarDef, candidate: CalendarDef
) -> tuple[int, int]:
    """How many stored date SIDES would be invalid under the candidate
    definition (deleted era, out-of-range year, deleted month, day past the
    leap-adjusted month length), once they have the new numbers of their
    months. And how many ranges would end before they start, though their sides
    are valid. What's wrong already doesn't count, as the edit isn't to blame:
    an inverted range, or a date in another calendar. O(dated rows) — fine at
    world scale."""
    numbers = _new_month_numbers(current, candidate)
    invalid = inverted = 0
    for model in DATED_MODELS:
        rows = await db.scalars(dated_rows_stmt(model, world_id))
        for row in rows:
            before = _dates_of(row)
            dates = before | {
                name: numbers.get(before[name], 0)  # 0 is no month of any calendar
                for name in ("start_month", "end_month")
                if before[name] is not None
            }
            invalid_sides = sum(
                _has_date(current, before, side) and not _has_date(candidate, dates, side)
                for side in ("start", "end")
            )
            invalid += invalid_sides
            inverted += (
                not invalid_sides
                and dates_svc.validate_range(candidate, dates) is not None
                and dates_svc.validate_range(current, before) is None
            )
    return invalid, inverted


async def _renumber_months(db: AsyncSession, current: CalendarDef, candidate: CalendarDef) -> None:
    """Keeps every stored date of the calendar in its month when that gets
    another number. One in a deleted month keeps its year. In the active
    calendar only old versions of entities can have those (count_invalid_dates).

    Nobody edited the things that have these dates, so that isn't recorded: no
    version is added, and `updated_at` stays."""
    numbers = _new_month_numbers(current, candidate)
    old_numbers = [m.position + 1 for m in current.months]
    changes = {old: numbers.get(old) for old in old_numbers if numbers.get(old) != old}
    if not changes:
        return
    era_ids = [e.id for e in current.eras]
    for model in (*DATED_MODELS, EntityVersion):
        affected, values = [], {}
        for side in ("start", "end"):
            era, month, day = (getattr(model, f"{side}_{p}") for p in ("era_id", "month", "day"))
            is_affected = and_(era.in_(era_ids), month.in_(changes))
            # The type is for the None of a deleted month.
            number = case({old: literal(new, Integer) for old, new in changes.items()}, value=month)
            values[month] = case((is_affected, number), else_=month)
            values[day] = case((and_(is_affected, number.is_(None)), None), else_=day)
            affected.append(is_affected)
        if model is not EntityVersion:
            # In id order, like load_entities_in_world. That also waits for
            # saves that add a version with the dates as they were.
            await db.execute(
                select(model.id)
                .where(or_(*affected))
                .order_by(model.id)
                .with_for_update(key_share=True)
            )
            values[model.updated_at] = model.updated_at
        await db.execute(
            update(model)
            .where(or_(*affected))
            .values(values)
            .execution_options(synchronize_session=False)
        )


def _check_ids(what: str, parts: Iterable[Any], rows: Iterable[Any]) -> None:
    ids = [part.id for part in parts if part.id is not None]
    if not {row.id for row in rows}.issuperset(ids):
        raise engine.CalendarDateError(f"unknown {what} id")
    if len(set(ids)) < len(ids):
        raise engine.CalendarDateError(f"repeated {what} id")


def _update_in_place(
    rows: list[Any], specs: Iterable[EraDef | MonthDef], model: type[CalendarEra | CalendarMonth]
) -> None:
    """Makes the rows say what the specs do, adding one for each new spec. The
    fields of the specs are columns of the rows."""
    by_id = {row.id: row for row in rows}
    for spec in specs:
        row = by_id.get(spec.id)
        if row is None:
            rows.append(model(**vars(spec)))
        else:
            for name, value in vars(spec).items():
                setattr(row, name, value)


async def replace_definition(db: AsyncSession, cal: Calendar, payload) -> None:
    """Wholesale nested replace in one transaction (caller commits).

    Eras and months are diffed by id and updated IN PLACE. Stored dates refer
    to eras: naive delete-and-recreate would trip the ON DELETE RESTRICT
    backstop even for legal edits. They address months by NUMBER, which is
    rewritten where a month gets another one. That's done for a calendar that
    isn't active too: old versions can have dates in it that couldn't be
    converted, and they count again once it's active.
    Weekdays/rules are recreated (nothing references them). Raises
    CalendarDateError (422) on a bad definition or an unknown or repeated id,
    BreakingEditError (409) when editing the active calendar would strand
    stored dates.

    `cal` is either new, and nobody else can see it yet, or was loaded after
    lock_calendars(changing=True).
    """
    _check_ids("era", payload.eras, cal.eras)
    _check_ids("month", payload.months, cal.months)
    candidate = build_candidate_def(cal, payload)
    engine.validate_definition(candidate)
    current = load_def(cal)
    if cal.is_active:
        invalid, inverted = await count_invalid_dates(db, cal.world_id, current, candidate)
        if invalid or inverted:
            raise BreakingEditError(invalid, inverted)
    # Before the eras are changed: a save that has its entity already may still
    # need to look at the era, and would wait for us while we wait for the
    # entity.
    await _renumber_months(db, current, candidate)

    cal.name = payload.name
    cal.description = payload.description
    cal.anchor_day_offset = payload.anchor_day_offset
    cal.epoch_weekday = payload.epoch_weekday

    # Children out first: the (calendar_id, position) unique constraints are
    # not deferred, so deletes must flush before replacement inserts, and
    # kept eras and months park on offset positions before taking their final
    # ones.
    cal.leap_rules.clear()
    cal.weekdays.clear()
    for rows, specs in ((cal.eras, candidate.eras), (cal.months, candidate.months)):
        keep_ids = {spec.id for spec in specs}
        for row in [r for r in rows if r.id not in keep_ids]:
            rows.remove(row)  # delete-orphan; RESTRICT backstops references to eras
        for row in rows:
            row.position += 1000
    await db.flush()

    _update_in_place(cal.eras, candidate.eras, CalendarEra)
    _update_in_place(cal.months, candidate.months, CalendarMonth)
    cal.weekdays.extend(CalendarWeekday(position=i, name=n) for i, n in enumerate(payload.weekdays))
    await db.flush()
    cal.leap_rules.extend(
        CalendarLeapRule(
            every_n_years=r.every_n_years,
            month_id=candidate.months[r.month_index].id,
            day_delta=r.day_delta,
        )
        for r in payload.leap_rules
    )
    await db.flush()


async def activate_with_conversion(db: AsyncSession, world_id: uuid.UUID, target: Calendar) -> int:
    """Switch the storage calendar, bulk-converting every stored date
    through the shared day-axis in one transaction (caller commits), see
    dates.convert_dates. Returns the number of converted date sides; raises
    BreakingEditError with the count of unrepresentable dates (caller rolls
    back). `target` was loaded after lock_calendars(changing=True).

    The dates in old versions of entities are converted along, but don't count
    and don't stop it: one that can't be converted stays as it is."""
    source = await get_active_calendar(db, world_id)
    if source.id == target.id:
        return 0
    src, dst = load_def(source), load_def(target)
    era_ids = {e.id for e in src.eras}

    def convert(row) -> int:
        dates, impossible = dates_svc.convert_dates(src, dst, _dates_of(row))
        for field, value in dates.items():
            setattr(row, field, value)
        return impossible

    converted = 0
    failures = 0
    for model in DATED_MODELS:
        # Locked, as they can be edited or deleted meanwhile, and in id order,
        # like load_entities_in_world.
        rows = await db.scalars(
            dated_rows_stmt(model, world_id)
            .order_by(model.id)
            .with_for_update(key_share=True, of=model)
        )
        for row in rows:
            converted += (row.start_era_id in era_ids) + (row.end_era_id in era_ids)
            failures += convert(row)
            # Saved as it is, or it would become the moment of the switch: nobody
            # edited the thing that has the date.
            flag_modified(row, "updated_at")
    if failures:
        raise BreakingEditError(failures)
    # After the entities: a save of other fields, which adds a version with the
    # dates as they were, is done once its entity could be locked.
    versions = await db.scalars(
        select(EntityVersion)
        .options(load_only(*(getattr(EntityVersion, name) for name in dates_svc.DATE_FIELDS)))
        .where(EntityVersion.start_era_id.in_(era_ids) | EntityVersion.end_era_id.in_(era_ids))
    )
    for version in versions:
        convert(version)
    source.is_active = False
    await db.flush()  # the partial unique index frees before target claims it
    target.is_active = True
    return converted
