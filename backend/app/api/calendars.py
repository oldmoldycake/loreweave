import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.text import counted
from app.deps import CurrentUser, DbSession, WorldContext, require_world_access
from app.models import Calendar, User
from app.schemas.calendar import (
    ActivateOut,
    CalendarOut,
    CalendarPayload,
    EraOut,
    LeapRuleOut,
    MonthOut,
)
from app.services import calendar_store
from app.services.calendars import CalendarDateError

router = APIRouter(prefix="/worlds/{world_id}/calendars", tags=["calendars"])

Viewer = Annotated[WorldContext, Depends(require_world_access())]
Owner = Annotated[WorldContext, Depends(require_world_access("owner"))]


def _leap_rule_sort_key(r, pos_by_month_id: dict) -> tuple:
    """Canonical order for leap rules at the serialization boundary.

    CalendarLeapRule has no position column and its relationship orders by
    (random) UUID id, so a fresh DB load can return rules in a different
    order than the in-memory object right after create/PATCH. Sort by
    semantic content — the rule's month position, then every_n_years, then
    day_delta — with the row id only as a final, otherwise-meaningless
    tiebreaker so the sort is always total."""
    return (
        pos_by_month_id[r.month_id],
        r.every_n_years,
        r.day_delta,
        str(r.id),
    )


def calendar_out(cal: Calendar) -> CalendarOut:
    pos_by_month_id = {m.id: m.position for m in cal.months}
    leap_rules = sorted(cal.leap_rules, key=lambda r: _leap_rule_sort_key(r, pos_by_month_id))
    # eras/months/weekdays are indexed by ARRAY POSITION by both engines, but
    # replace_definition() mutates cal.eras/months in place — a kept row's
    # position in the Python list order does not necessarily track its
    # `.position` column after a diff (e.g. a new era inserted at position 0
    # gets appended, so it lands LAST in list order). Sort explicitly here
    # rather than relying on in-memory list order; a fresh DB load already
    # comes back position-ordered (relationship order_by), so this is a
    # no-op there and only matters right after a wholesale replace.
    eras = sorted(cal.eras, key=lambda e: e.position)
    months = sorted(cal.months, key=lambda m: m.position)
    weekdays = sorted(cal.weekdays, key=lambda w: w.position)
    return CalendarOut(
        id=cal.id,
        name=cal.name,
        description=cal.description,
        anchor_day_offset=cal.anchor_day_offset,
        epoch_weekday=cal.epoch_weekday,
        is_active=cal.is_active,
        eras=[EraOut.model_validate(e) for e in eras],
        months=[MonthOut.model_validate(m) for m in months],
        weekdays=[w.name for w in weekdays],
        leap_rules=[
            LeapRuleOut(
                every_n_years=r.every_n_years,
                month_index=pos_by_month_id[r.month_id],
                day_delta=r.day_delta,
            )
            for r in leap_rules
        ],
    )


async def _calendar_to_change(
    db: DbSession, world_id: uuid.UUID, user: User, calendar_id: uuid.UUID
) -> Calendar:
    await calendar_store.lock_calendars(db, world_id, user, changing=True)
    # Only now: whoever we waited for may have switched to it, or deleted it.
    cal = await db.scalar(
        select(Calendar).where(Calendar.id == calendar_id, Calendar.world_id == world_id)
    )
    if cal is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Calendar not found")
    return cal


@router.get("")
async def list_calendars(ctx: Viewer, db: DbSession) -> list[CalendarOut]:
    """Full nested definitions, active first — feeds the frontend engine."""
    cals = await db.scalars(
        select(Calendar)
        .where(Calendar.world_id == ctx.world.id)
        .order_by(Calendar.is_active.desc(), Calendar.name, Calendar.id)
    )
    return [calendar_out(c) for c in cals]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_calendar(payload: CalendarPayload, ctx: Owner, db: DbSession) -> CalendarOut:
    # Seed empty relationship collections: this object is constructed, not
    # queried, so the `lazy="selectin"` eager strategy never gets a chance
    # to attach — an untouched collection on a freshly-flushed (persistent)
    # object would otherwise fall back to an implicit lazy load, which the
    # async driver can't run outside a greenlet.
    cal = Calendar(
        world_id=ctx.world.id,
        name=payload.name,
        is_active=False,
        eras=[],
        months=[],
        weekdays=[],
        leap_rules=[],
    )
    db.add(cal)
    await db.flush()
    try:
        await calendar_store.replace_definition(db, cal, payload)
    except CalendarDateError as exc:
        await db.rollback()
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    await db.commit()
    # No db.refresh: expire_on_commit=False keeps cal's relationships as we
    # left them, already fully hydrated (flush assigns ids to new children
    # eagerly). A refresh would re-SELECT leap_rules ordered by their random
    # id (the model has no position column for them) — harmless now that
    # calendar_out() canonicalizes leap-rule order itself, but skipping the
    # refresh still saves the round trip.
    return calendar_out(cal)


@router.patch("/{calendar_id}")
async def update_calendar(
    calendar_id: uuid.UUID, payload: CalendarPayload, ctx: Owner, user: CurrentUser, db: DbSession
) -> CalendarOut:
    """Wholesale nested replace — no per-child CRUD. Breaking edits on the
    active calendar are blocked with 409 + affected-date count."""
    cal = await _calendar_to_change(db, ctx.world.id, user, calendar_id)
    try:
        await calendar_store.replace_definition(db, cal, payload)
        await db.commit()
    except calendar_store.BreakingEditError as exc:
        await db.rollback()
        if exc.dates:
            detail = counted(
                exc.dates,
                "stored date would become invalid — fix it first",
                "stored dates would become invalid — fix them first",
            )
        else:
            ranges = counted(
                exc.ranges,
                "date range would end before it starts — change it first",
                "date ranges would end before they start — change them first",
            )
            detail = f"In this calendar, {ranges}"
        raise HTTPException(status.HTTP_409_CONFLICT, detail) from None
    except CalendarDateError as exc:
        await db.rollback()
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    except IntegrityError:  # RESTRICT backstop — should be pre-empted above
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Calendar edit conflicts with stored dates"
        ) from None
    # See create_calendar: no refresh needed (and a refresh would reorder
    # leap_rules randomly).
    return calendar_out(cal)


@router.delete("/{calendar_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_calendar(
    calendar_id: uuid.UUID, ctx: Owner, user: CurrentUser, db: DbSession
) -> None:
    cal = await _calendar_to_change(db, ctx.world.id, user, calendar_id)
    if cal.is_active:
        raise HTTPException(status.HTTP_409_CONFLICT, "Cannot delete the active calendar")
    # Switching converts every date, so there are normally none in this calendar.
    # If there are, the database refuses to delete its eras.
    await db.delete(cal)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Dates still use this calendar") from None


@router.post("/{calendar_id}/activate")
async def activate_calendar(
    calendar_id: uuid.UUID, ctx: Owner, user: CurrentUser, db: DbSession
) -> ActivateOut:
    """Switch the storage calendar, converting every stored date through the
    world-day axis in one transaction. 409 + count if any date has no
    representation in the target."""
    cal = await _calendar_to_change(db, ctx.world.id, user, calendar_id)
    try:
        converted = await calendar_store.activate_with_conversion(db, ctx.world.id, cal)
        await db.commit()
    except calendar_store.BreakingEditError as exc:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"{counted(exc.dates, 'stored date', 'stored dates')} cannot be represented"
            " in this calendar",
        ) from None
    # cal is `target`; activate_with_conversion flips is_active on it
    # directly, so it's already current — no refresh needed.
    return ActivateOut(calendar=calendar_out(cal), converted_dates=converted)
