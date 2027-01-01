/** TS twin of backend/app/services/calendars.py — pure integer math over a
 * calendar definition fetched from the API. Field names are snake_case on
 * purpose: CalendarDef is shape-compatible with CalendarOut (only leap
 * rules differ: month_index -> month_position via engineDefFrom).
 *
 * Same conventions as the backend engine: 0-based era/month positions,
 * 1-based years/days; the "axis year" is continuous (backward first era =
 * axis years 0, -1, ...); toWorldDay returns the SHARED-axis day (local +
 * anchor_day_offset). All values stay far inside Number.MAX_SAFE_INTEGER
 * for any realistic calendar.
 */
import type { CalendarOut } from '../../api/generated/types.gen'
import { plural } from './plural'

export class CalendarDateError extends Error {}

export interface EraDef {
  id: string | null
  position: number
  name: string
  abbreviation: string
  year_count: number | null
  counts_backward: boolean
}

export interface MonthDef {
  position: number
  name: string
  day_count: number
  is_intercalary: boolean
}

export interface LeapRuleDef {
  every_n_years: number
  month_position: number
  day_delta: number
}

export interface CalendarDef {
  eras: EraDef[]
  months: MonthDef[]
  weekdays: string[]
  leap_rules: LeapRuleDef[]
  anchor_day_offset: number
  epoch_weekday: number
}

/** One that is stored, unlike what a form holds. */
export interface StoredCalendarDef extends CalendarDef {
  id: string
}

const fdiv = (a: number, b: number) => Math.floor(a / b)
const mod = (a: number, b: number) => ((a % b) + b) % b
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
const lcm2 = (a: number, b: number) => (a / gcd(a, b)) * b

function multiplesIn(n: number, lo: number, hi: number): number {
  if (hi < lo) return 0
  return fdiv(hi, n) - fdiv(lo - 1, n)
}

export function baseYearLength(cal: CalendarDef): number {
  return cal.months.reduce((sum, m) => sum + m.day_count, 0)
}

export function yearLength(cal: CalendarDef, axisYear: number): number {
  return cal.leap_rules.reduce(
    (sum, r) => sum + (axisYear % r.every_n_years === 0 ? r.day_delta : 0),
    baseYearLength(cal),
  )
}

export function monthLength(cal: CalendarDef, axisYear: number, monthPos: number): number {
  return cal.leap_rules.reduce(
    (sum, r) =>
      sum +
      (r.month_position === monthPos && axisYear % r.every_n_years === 0 ? r.day_delta : 0),
    cal.months[monthPos].day_count,
  )
}

export function axisYearOf(cal: CalendarDef, eraPos: number, year: number): number {
  const era = cal.eras[eraPos]
  if (era.counts_backward) return 1 - year
  let offset = 0
  for (const e of cal.eras.slice(0, eraPos)) {
    if (!e.counts_backward) offset += e.year_count! // interior eras are closed
  }
  return offset + year
}

function daysBeforeAxisYear(cal: CalendarDef, axisYear: number): number {
  let lo: number, hi: number, sign: number
  if (axisYear >= 1) [lo, hi, sign] = [1, axisYear - 1, 1]
  else [lo, hi, sign] = [axisYear, 0, -1]
  let days = Math.max(0, hi - lo + 1) * baseYearLength(cal)
  for (const r of cal.leap_rules) days += r.day_delta * multiplesIn(r.every_n_years, lo, hi)
  return sign * days
}

export function toWorldDay(
  cal: CalendarDef, eraPos: number, year: number, monthPos: number, day: number,
): number {
  const ay = axisYearOf(cal, eraPos, year)
  let days = daysBeforeAxisYear(cal, ay)
  for (let p = 0; p < monthPos; p++) days += monthLength(cal, ay, p)
  return days + (day - 1) + cal.anchor_day_offset
}

export function eraYearFromAxis(cal: CalendarDef, ay: number): [number, number] {
  const first = cal.eras[0]
  if (ay <= 0) {
    if (!first.counts_backward) throw new CalendarDateError('date precedes the first era')
    const year = 1 - ay
    if (first.year_count != null && year > first.year_count)
      throw new CalendarDateError('date precedes the first era')
    return [0, year]
  }
  let offset = 0
  for (const e of cal.eras) {
    if (e.counts_backward) continue
    if (e.year_count == null || ay - offset <= e.year_count) return [e.position, ay - offset]
    offset += e.year_count
  }
  throw new CalendarDateError('date exceeds the final era')
}

export function fromWorldDay(
  cal: CalendarDef, worldDay: number,
): [number, number, number, number] {
  const local = worldDay - cal.anchor_day_offset
  const base = baseYearLength(cal)
  let ay: number
  if (cal.leap_rules.length > 0) {
    const L = cal.leap_rules.map((r) => r.every_n_years).reduce(lcm2, 1)
    const meanNum =
      base * L + cal.leap_rules.reduce((s, r) => s + r.day_delta * (L / r.every_n_years), 0)
    ay = 1 + fdiv(local * L, meanNum)
  } else {
    ay = 1 + fdiv(local, base)
  }
  while (daysBeforeAxisYear(cal, ay + 1) <= local) ay += 1
  while (daysBeforeAxisYear(cal, ay) > local) ay -= 1
  let doy = local - daysBeforeAxisYear(cal, ay)
  for (const m of cal.months) {
    const ml = monthLength(cal, ay, m.position)
    if (doy < ml) {
      const [eraPos, year] = eraYearFromAxis(cal, ay)
      return [eraPos, year, m.position, doy + 1]
    }
    doy -= ml
  }
  throw new Error('unreachable: day fell past year end')
}

function noninterDaysBeforeAxisYear(cal: CalendarDef, axisYear: number): number {
  let lo: number, hi: number, sign: number
  if (axisYear >= 1) [lo, hi, sign] = [1, axisYear - 1, 1]
  else [lo, hi, sign] = [axisYear, 0, -1]
  const base = cal.months.reduce((s, m) => s + (m.is_intercalary ? 0 : m.day_count), 0)
  let days = Math.max(0, hi - lo + 1) * base
  for (const r of cal.leap_rules) {
    if (!cal.months[r.month_position].is_intercalary)
      days += r.day_delta * multiplesIn(r.every_n_years, lo, hi)
  }
  return sign * days
}

export function weekdayOf(cal: CalendarDef, worldDay: number): number | null {
  if (cal.weekdays.length === 0) return null
  const [eraPos, year, monthPos, day] = fromWorldDay(cal, worldDay)
  if (cal.months[monthPos].is_intercalary) return null
  const ay = axisYearOf(cal, eraPos, year)
  let n = noninterDaysBeforeAxisYear(cal, ay) + (day - 1)
  for (let p = 0; p < monthPos; p++) {
    if (!cal.months[p].is_intercalary) n += monthLength(cal, ay, p)
  }
  return mod(cal.epoch_weekday + n, cal.weekdays.length)
}

export function eraPosition(cal: CalendarDef, eraId: string): number {
  const era = cal.eras.find((e) => e.id === eraId)
  if (!era) throw new CalendarDateError('unknown era')
  return era.position
}

export function earliestWorldDay(
  cal: CalendarDef, eraPos: number, year: number,
  monthPos?: number | null, day?: number | null,
): number {
  return toWorldDay(cal, eraPos, year, monthPos ?? 0, day ?? 1)
}

/** Mirrors backend period_bounds: the first and last world day of a date of any
 * precision. A month that leap rules leave without days counts as one day: the
 * one it would start on, which can be in the next year or after the calendar's
 * last. */
export function periodBounds(
  cal: CalendarDef, eraPos: number, year: number,
  monthPos?: number | null, day?: number | null,
): [number, number] {
  const first = earliestWorldDay(cal, eraPos, year, monthPos, day)
  if (day != null) return [first, first]
  const ay = axisYearOf(cal, eraPos, year)
  const length = monthPos == null ? yearLength(cal, ay) : monthLength(cal, ay, monthPos)
  return [first, first + Math.max(length, 1) - 1]
}

/** Mirrors backend validate_date; returns the message (null = valid) —
 * kinder to form code than exceptions. */
export function validateDate(
  cal: CalendarDef, eraPos: number, year: number,
  monthPos?: number | null, day?: number | null,
): string | null {
  if (eraPos < 0 || eraPos >= cal.eras.length) return 'unknown era'
  const era = cal.eras[eraPos]
  if (year < 1) return 'year must be 1 or greater'
  if (era.year_count != null && year > era.year_count)
    return `${era.name} has only ${plural(era.year_count, 'year')}`
  if (monthPos == null) return null
  if (monthPos < 0 || monthPos >= cal.months.length) return 'unknown month'
  if (day == null) return null
  const ml = monthLength(cal, axisYearOf(cal, eraPos, year), monthPos)
  if (day < 1 || day > ml)
    return `${cal.months[monthPos].name} has ${plural(ml, 'day')} in that year`
  return null
}

/** Mirrors backend dates.start_sort_key: (nulls_last, earliest_world_day,
 * month or 0, day or 0). An era this calendar doesn't have counts as undated.
 * month/day arguments are 1-BASED (storage form). */
export function startSortKey(
  cal: CalendarDef,
  eraId: string | null | undefined,
  year: number | null | undefined,
  month: number | null | undefined,
  day: number | null | undefined,
): [number, number, number, number] {
  const era = cal.eras.find((e) => e.id === eraId)
  if (year == null || !era) return [1, 0, 0, 0]
  const wd = earliestWorldDay(
    cal, era.position, year, month == null ? null : month - 1, day,
  )
  return [0, wd, month ?? 0, day ?? 0]
}

/** CalendarOut -> engine form. months arrive position-ordered, so a leap
 * rule's month_index IS its month_position. */
export function engineDefFrom(out: CalendarOut): StoredCalendarDef {
  return {
    id: out.id,
    anchor_day_offset: out.anchor_day_offset,
    epoch_weekday: out.epoch_weekday,
    eras: out.eras.map((e) => ({
      id: e.id, position: e.position, name: e.name, abbreviation: e.abbreviation,
      year_count: e.year_count ?? null, counts_backward: e.counts_backward,
    })),
    months: out.months.map((m) => ({
      position: m.position, name: m.name, day_count: m.day_count,
      is_intercalary: m.is_intercalary,
    })),
    weekdays: out.weekdays,
    leap_rules: out.leap_rules.map((r) => ({
      every_n_years: r.every_n_years, month_position: r.month_index,
      day_delta: r.day_delta,
    })),
  }
}
