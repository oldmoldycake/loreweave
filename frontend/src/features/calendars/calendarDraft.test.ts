import { describe, expect, it } from 'vitest'
import type { CalendarOut } from '../../api/generated/types.gen'
import {
  type CalendarDraft,
  draftFromCalendar,
  draftToPayload,
  emptyDraft,
  moveItem,
  moveMonth,
  removeMonth,
  removeWeekday,
} from './calendarDraft'

const OUT: CalendarOut = {
  id: 'c1', name: 'Tally', description: 'd', anchor_day_offset: 5,
  epoch_weekday: 2, is_active: true,
  eras: [
    { id: 'e0', position: 0, name: 'Dawn Years', abbreviation: 'DY',
      year_count: null, counts_backward: true },
    { id: 'e1', position: 1, name: 'First Weave', abbreviation: 'FW',
      year_count: 300, counts_backward: false },
  ],
  months: [
    { id: 'm0', position: 0, name: 'Deepwinter', day_count: 30, is_intercalary: false },
    { id: 'm1', position: 1, name: 'Midwinter Rest', day_count: 1, is_intercalary: true },
  ],
  weekdays: ['Spindle', 'Warp'],
  leap_rules: [{ every_n_years: 5, month_index: 1, day_delta: 1 }],
}

describe('calendarDraft', () => {
  it('round-trips CalendarOut -> draft -> payload, keeping era and month ids', () => {
    const result = draftToPayload(draftFromCalendar(OUT))
    expect('payload' in result).toBe(true)
    if (!('payload' in result)) return
    expect(result.payload.name).toBe('Tally')
    expect(result.payload.anchor_day_offset).toBe(5)
    expect(result.payload.eras[0]).toEqual({
      id: 'e0', name: 'Dawn Years', abbreviation: 'DY',
      year_count: null, counts_backward: true,
    })
    expect(result.payload.eras[1].year_count).toBe(300)
    expect(result.payload.months[1]).toEqual({
      id: 'm1', name: 'Midwinter Rest', day_count: 1, is_intercalary: true,
    })
    expect(result.payload.leap_rules).toEqual([
      { every_n_years: 5, month_index: 1, day_delta: 1 },
    ])
  })

  it('rejects non-numeric and empty required fields with a message', () => {
    const draft = draftFromCalendar(OUT)
    draft.months[0].dayCount = 'abc'
    expect(draftToPayload(draft)).toEqual({ error: 'Month day counts must be whole numbers' })
    const named = draftFromCalendar(OUT)
    named.eras[0].name = '  '
    expect(draftToPayload(named)).toEqual({ error: 'Every era needs a name and abbreviation' })
  })

  it('emptyDraft starts usable: one forward era, one month, no weekdays', () => {
    const result = draftToPayload(emptyDraft())
    expect('payload' in result).toBe(true)
    if (!('payload' in result)) return
    expect(result.payload.eras[0].id).toBeUndefined()
    expect(result.payload.months[0].id).toBeUndefined()
  })

  it('moveItem swaps without mutating', () => {
    const list = ['a', 'b', 'c']
    expect(moveItem(list, 2, -1)).toEqual(['a', 'c', 'b'])
    expect(moveItem(list, 0, -1)).toEqual(['a', 'b', 'c']) // clamped
    expect(list).toEqual(['a', 'b', 'c'])
  })
})

describe('moving and removing what other parts point at', () => {
  const DRAFT: CalendarDraft = {
    ...emptyDraft(),
    months: ['Jan', 'Feb', 'Mar', 'Apr'].map((name) => ({
      id: name, name, dayCount: '30', isIntercalary: false,
    })),
    weekdays: ['Sun', 'Moon', 'Star'],
    rules: ['0', '1', '2', '3', '1'].map((monthIndex, i) => ({
      everyN: String(i + 1), monthIndex, dayDelta: '1',
    })),
  }
  const names = (d: CalendarDraft) => d.months.map((m) => m.name)
  /** every N years -> the month it changes */
  const leapMonths = (d: CalendarDraft) =>
    Object.fromEntries(d.rules.map((r) => [r.everyN, d.months[Number(r.monthIndex)].name]))

  it.each([
    [1, 1, ['Jan', 'Mar', 'Feb', 'Apr']],
    [1, -1, ['Feb', 'Jan', 'Mar', 'Apr']],
    [0, -1, ['Jan', 'Feb', 'Mar', 'Apr']],
    [3, 1, ['Jan', 'Feb', 'Mar', 'Apr']],
  ])('moveMonth(%i, %i) leaves every leap rule on its month', (index, delta, order) => {
    const moved = moveMonth(DRAFT, index, delta)
    expect(names(moved)).toEqual(order)
    expect(leapMonths(moved)).toEqual({ 1: 'Jan', 2: 'Feb', 3: 'Mar', 4: 'Apr', 5: 'Feb' })
  })

  it.each([
    [0, { 2: 'Feb', 3: 'Mar', 4: 'Apr', 5: 'Feb' }],
    [1, { 1: 'Jan', 3: 'Mar', 4: 'Apr' }],
    [3, { 1: 'Jan', 2: 'Feb', 3: 'Mar', 5: 'Feb' }],
  ])('removeMonth(%i) takes its leap rules along, and no others', (index, rules) => {
    const removed = removeMonth(DRAFT, index)
    expect(names(removed)).toEqual(names(DRAFT).filter((_, i) => i !== index))
    expect(leapMonths(removed)).toEqual(rules)
  })

  it.each([
    ['Sun', 'Star', 'Star'],
    ['Star', 'Sun', 'Sun'],
    // The first day itself: the one that follows it in the week.
    ['Moon', 'Moon', 'Star'],
    ['Star', 'Star', 'Sun'],
  ])('without %s, a first day on %s becomes %s', (day, first, expected) => {
    const epochWeekday = String(DRAFT.weekdays.indexOf(first))
    const index = DRAFT.weekdays.indexOf(day)
    const removed = removeWeekday({ ...DRAFT, epochWeekday }, index)
    expect(removed.weekdays).toEqual(DRAFT.weekdays.filter((w) => w !== day))
    expect(removed.weekdays[Number(removed.epochWeekday)]).toBe(expected)
  })

  it('without any weekday left, the first is the first that is added', () => {
    const removed = removeWeekday({ ...DRAFT, weekdays: ['Sun'], epochWeekday: '0' }, 0)
    expect(removed).toMatchObject({ weekdays: [], epochWeekday: '0' })
  })

  it('leaves the draft it was given alone', () => {
    const before = structuredClone(DRAFT)
    moveMonth(DRAFT, 1, 1)
    removeMonth(DRAFT, 1)
    removeWeekday(DRAFT, 0)
    expect(DRAFT).toEqual(before)
  })
})
