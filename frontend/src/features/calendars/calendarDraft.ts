/** Builder form state: strings for every numeric input (house pattern —
 * a typo must never coerce to a surprise number), converted to a
 * CalendarPayload only at submit time. */
import type { CalendarOut, CalendarPayload } from '../../api/generated/types.gen'

export interface EraDraft {
  id: string | null
  name: string
  abbreviation: string
  yearCount: string // '' = open-ended
  countsBackward: boolean
}

export interface MonthDraft {
  name: string
  dayCount: string
  isIntercalary: boolean
}

export interface RuleDraft {
  everyN: string
  monthIndex: string // stringified select value
  dayDelta: string
}

export interface CalendarDraft {
  name: string
  description: string
  anchorDayOffset: string
  epochWeekday: string
  eras: EraDraft[]
  months: MonthDraft[]
  weekdays: string[]
  rules: RuleDraft[]
}

export function emptyDraft(): CalendarDraft {
  return {
    name: 'New Calendar', description: '', anchorDayOffset: '0', epochWeekday: '0',
    eras: [{ id: null, name: 'First Era', abbreviation: 'FE', yearCount: '', countsBackward: false }],
    months: [{ name: 'First Month', dayCount: '30', isIntercalary: false }],
    weekdays: [],
    rules: [],
  }
}

export function draftFromCalendar(out: CalendarOut): CalendarDraft {
  return {
    name: out.name,
    description: out.description,
    anchorDayOffset: String(out.anchor_day_offset),
    epochWeekday: String(out.epoch_weekday),
    eras: out.eras.map((e) => ({
      id: e.id, name: e.name, abbreviation: e.abbreviation,
      yearCount: e.year_count == null ? '' : String(e.year_count),
      countsBackward: e.counts_backward,
    })),
    months: out.months.map((m) => ({
      name: m.name, dayCount: String(m.day_count), isIntercalary: m.is_intercalary,
    })),
    weekdays: [...out.weekdays],
    rules: out.leap_rules.map((r) => ({
      everyN: String(r.every_n_years),
      monthIndex: String(r.month_index),
      dayDelta: String(r.day_delta),
    })),
  }
}

const int = (v: string): number | null => {
  const t = v.trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isInteger(n) ? n : null
}

export function draftToPayload(
  d: CalendarDraft,
): { payload: CalendarPayload } | { error: string } {
  if (!d.name.trim()) return { error: 'The calendar needs a name' }
  const anchor = int(d.anchorDayOffset)
  const epoch = int(d.epochWeekday)
  if (anchor == null || epoch == null || epoch < 0)
    return { error: 'Anchor offset and epoch weekday must be whole numbers' }
  const eras: CalendarPayload['eras'] = []
  for (const e of d.eras) {
    if (!e.name.trim() || !e.abbreviation.trim())
      return { error: 'Every era needs a name and abbreviation' }
    const yearCount = int(e.yearCount)
    if (e.yearCount.trim() !== '' && (yearCount == null || yearCount < 1))
      return { error: 'Era year counts must be whole numbers (blank = open-ended)' }
    eras.push({
      id: e.id ?? undefined, name: e.name.trim(), abbreviation: e.abbreviation.trim(),
      year_count: yearCount, counts_backward: e.countsBackward,
    })
  }
  const months: CalendarPayload['months'] = []
  for (const m of d.months) {
    if (!m.name.trim()) return { error: 'Every month needs a name' }
    const dayCount = int(m.dayCount)
    if (dayCount == null || dayCount < 1)
      return { error: 'Month day counts must be whole numbers' }
    months.push({ name: m.name.trim(), day_count: dayCount, is_intercalary: m.isIntercalary })
  }
  if (d.weekdays.some((w) => !w.trim()))
    return { error: 'Every weekday needs a name' }
  const rules: CalendarPayload['leap_rules'] = []
  for (const r of d.rules) {
    const everyN = int(r.everyN)
    const monthIndex = int(r.monthIndex)
    const dayDelta = int(r.dayDelta)
    if (everyN == null || everyN < 1 || monthIndex == null || dayDelta == null)
      return { error: 'Leap rules need whole numbers (every N years, day delta)' }
    rules.push({ every_n_years: everyN, month_index: monthIndex, day_delta: dayDelta })
  }
  return {
    payload: {
      name: d.name.trim(), description: d.description,
      anchor_day_offset: anchor, epoch_weekday: epoch,
      eras, months, weekdays: d.weekdays.map((w) => w.trim()), leap_rules: rules,
    },
  }
}

export function moveItem<T>(list: T[], index: number, delta: number): T[] {
  const target = index + delta
  if (target < 0 || target >= list.length) return [...list]
  const next = [...list]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}
