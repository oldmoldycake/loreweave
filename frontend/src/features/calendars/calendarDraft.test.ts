import { describe, expect, it } from 'vitest'
import type { CalendarOut } from '../../api/generated/types.gen'
import { draftFromCalendar, draftToPayload, emptyDraft, moveItem } from './calendarDraft'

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
  it('round-trips CalendarOut -> draft -> payload, keeping era ids', () => {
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
    expect(result.payload.months[1].is_intercalary).toBe(true)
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
  })

  it('moveItem swaps without mutating', () => {
    const list = ['a', 'b', 'c']
    expect(moveItem(list, 2, -1)).toEqual(['a', 'c', 'b'])
    expect(moveItem(list, 0, -1)).toEqual(['a', 'b', 'c']) // clamped
    expect(list).toEqual(['a', 'b', 'c'])
  })
})
