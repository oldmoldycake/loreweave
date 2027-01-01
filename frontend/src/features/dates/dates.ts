/** Calendar-aware in-world dates — frontend twin of
 * backend/app/services/dates.py, rendering through the TS engine
 * (src/features/calendars/engine.ts). ALL date formatting/parsing stays in
 * this module. Every formatter degrades to the v1.0 numeric form when no
 * calendar is available (loading) or an era id is stale. */
import {
  type CalendarDef,
  type StoredCalendarDef,
  axisYearOf,
  eraPosition,
  eraYearFromAxis,
  fromWorldDay,
  periodBounds,
  toWorldDay,
  validateDate,
  weekdayOf,
} from '../calendars/engine'

export interface DateRangeDraft {
  se: string // start era id ('' = none)
  sy: string
  sm: string
  sd: string
  ee: string
  ey: string
  em: string
  ed: string
}

export const EMPTY_DATES: DateRangeDraft = {
  se: '', sy: '', sm: '', sd: '', ee: '', ey: '', em: '', ed: '',
}

/** Structural match for EntityOut, RelationshipOut and the timeline items. */
export type DateParts = {
  start_era_id?: string | null
  start_year?: number | null
  start_month?: number | null
  start_day?: number | null
  end_era_id?: string | null
  end_year?: number | null
  end_month?: number | null
  end_day?: number | null
}

function fmtNumeric(y?: number | null, m?: number | null, d?: number | null): string {
  if (y == null) return ''
  return [y, m, d].filter((part) => part != null).join('-')
}

function fmtDate(
  cal: CalendarDef | null | undefined,
  eraId: string | null | undefined,
  y?: number | null,
  m?: number | null,
  d?: number | null,
): string {
  if (y == null) return ''
  if (!cal || eraId == null) return fmtNumeric(y, m, d)
  const era = cal.eras.find((e) => e.id === eraId)
  const monthName = m != null ? cal.months[m - 1]?.name : undefined
  if (!era || (m != null && monthName == null)) return fmtNumeric(y, m, d)
  const core = `${era.abbreviation} ${y}`
  if (monthName == null) return core
  if (d == null) return `${monthName}, ${core}`
  try {
    const wd = weekdayOf(cal, toWorldDay(cal, era.position, y, m! - 1, d))
    const base = `${d} ${monthName}, ${core}`
    return wd == null ? base : `${cal.weekdays[wd]}, ${base}`
  } catch {
    return fmtNumeric(y, m, d) // stored date invalid for this calendar
  }
}

export function fmtRange(parts: DateParts, cal?: CalendarDef | null): string {
  const start = fmtDate(cal, parts.start_era_id, parts.start_year, parts.start_month, parts.start_day)
  const end = fmtDate(cal, parts.end_era_id, parts.end_year, parts.end_month, parts.end_day)
  if (start && end) return `${start} – ${end}`
  if (start) return `from ${start}`
  if (end) return `until ${end}`
  return ''
}

/** Read-only conversion of a start date into an anchored extra calendar,
 * keeping the original's precision. A year or month goes by its middle day, or
 * one of the two it has there: backend dates.convert_dates says which and why.
 * Null when undated/unrepresentable. */
export function fmtConvertedStart(
  active: StoredCalendarDef, target: StoredCalendarDef, parts: DateParts,
): string | null {
  if (parts.start_year == null || parts.start_era_id == null) return null
  try {
    const [first, last] = periodBounds(
      active, eraPosition(active, parts.start_era_id), parts.start_year,
      parts.start_month != null ? parts.start_month - 1 : null, parts.start_day,
    )
    const middle = Math.floor((first + last + (active.id > target.id ? 1 : 0)) / 2)
    const [eraPos, y, monthPos, d] = fromWorldDay(target, middle)
    const abbr = target.eras[eraPos].abbreviation
    if (parts.start_day != null)
      return `${d} ${target.months[monthPos].name}, ${abbr} ${y}`
    if (parts.start_month != null)
      return `${target.months[monthPos].name}, ${abbr} ${y}`
    return `${abbr} ${y}`
  } catch {
    return null
  }
}

/** The year counted straight through all eras, so that years can be compared
 * and stepped through. Null for no year, or an era the calendar doesn't have. */
export function axisYear(
  cal: CalendarDef, eraId?: string | null, year?: number | null,
): number | null {
  const era = cal.eras.find((e) => e.id === eraId)
  return era && year != null ? axisYearOf(cal, era.position, year) : null
}

/** And back: "SW 743". Null for a year before or after the calendar's eras. */
export function fmtAxisYear(cal: CalendarDef, axis: number): string | null {
  try {
    const [eraPos, year] = eraYearFromAxis(cal, axis)
    return `${cal.eras[eraPos].abbreviation} ${year}`
  } catch {
    return null
  }
}

const str = (v?: number | null): string => (v == null ? '' : String(v))

export function dateDraftFrom(parts: DateParts): DateRangeDraft {
  return {
    se: parts.start_era_id ?? '',
    sy: str(parts.start_year), sm: str(parts.start_month), sd: str(parts.start_day),
    ee: parts.end_era_id ?? '',
    ey: str(parts.end_year), em: str(parts.end_month), ed: str(parts.end_day),
  }
}

const toInt = (v: string): number | undefined => (v.trim() === '' ? undefined : Number(v))
const toIntOrNull = (v: string): number | null => (v.trim() === '' ? null : Number(v))
const toId = (v: string): string | undefined => (v === '' ? undefined : v)
const toIdOrNull = (v: string): string | null => (v === '' ? null : v)

/** Create payloads: blanks are omitted (server defaults them to null). */
export function dateDraftToCreate(d: DateRangeDraft) {
  return {
    start_era_id: toId(d.se),
    start_year: toInt(d.sy), start_month: toInt(d.sm), start_day: toInt(d.sd),
    end_era_id: toId(d.ee),
    end_year: toInt(d.ey), end_month: toInt(d.em), end_day: toInt(d.ed),
  }
}

/** PATCH payloads: blanks become explicit null — the server-side "clear". */
export function dateDraftToPatch(d: DateRangeDraft) {
  return {
    start_era_id: toIdOrNull(d.se),
    start_year: toIntOrNull(d.sy), start_month: toIntOrNull(d.sm), start_day: toIntOrNull(d.sd),
    end_era_id: toIdOrNull(d.ee),
    end_year: toIntOrNull(d.ey), end_month: toIntOrNull(d.em), end_day: toIntOrNull(d.ed),
  }
}

export const DATE_FIELD_ERROR = 'Date parts must be numbers'

/** NaN JSON-serializes to null — the clear sentinel — so a typo like "abc"
 * must never reach a payload (v0.3 lesson). Era ids are select values and
 * need no numeric guard. */
export function datesAreValid(d: DateRangeDraft): boolean {
  return [d.sy, d.sm, d.sd, d.ey, d.em, d.ed].every(isDatePart)
}

/** Whether what's typed as a year, month or day is a number, or blank. */
export const isDatePart = (typed: string) =>
  typed.trim() === '' || !Number.isNaN(Number(typed))

/** Inline calendar validation for one draft side; server remains the
 * authority (this is a courtesy, mirroring its messages). */
export function dateSideError(
  cal: CalendarDef, d: DateRangeDraft, side: 'start' | 'end',
): string | null {
  const [eraId, y, m, day] =
    side === 'start' ? [d.se, d.sy, d.sm, d.sd] : [d.ee, d.ey, d.em, d.ed]
  const year = toInt(y)
  const month = toInt(m)
  const dayN = toInt(day)
  if (eraId === '' && year == null && month == null && dayN == null) return null
  if (eraId !== '' && year == null) return `the ${side} era needs a year`
  if (eraId === '') return `the ${side} date needs an era`
  if ([year, month, dayN].some((v) => v != null && Number.isNaN(v)))
    return DATE_FIELD_ERROR
  const era = cal.eras.find((e) => e.id === eraId)
  if (!era) return `the ${side} date needs an era`
  return validateDate(
    cal, era.position, year!, month != null ? month - 1 : null, dayN ?? null,
  )
}
