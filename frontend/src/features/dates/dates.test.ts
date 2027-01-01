import { describe, expect, it } from 'vitest'
import type { StoredCalendarDef } from '../calendars/engine'
import {
  axisYear,
  dateDraftFrom,
  dateDraftToCreate,
  dateDraftToPatch,
  dateSideError,
  datesAreValid,
  EMPTY_DATES,
  fmtAxisYear,
  fmtConvertedStart,
  fmtRange,
} from './dates'

const TALLY: StoredCalendarDef = {
  id: 'tally',
  anchor_day_offset: 0,
  epoch_weekday: 2,
  eras: [
    { id: 'dy', position: 0, name: 'Dawn Years', abbreviation: 'DY',
      year_count: null, counts_backward: true },
    { id: 'fw', position: 1, name: 'First Weave', abbreviation: 'FW',
      year_count: 300, counts_backward: false },
  ],
  months: [
    { position: 0, name: 'Deepwinter', day_count: 30, is_intercalary: false },
    { position: 1, name: 'Midwinter Rest', day_count: 1, is_intercalary: true },
    { position: 2, name: 'Harvest', day_count: 30, is_intercalary: false },
  ],
  weekdays: ['Spindle', 'Warp', 'Weft', 'Dye', 'Loom', 'Rest'],
  leap_rules: [{ every_n_years: 5, month_position: 1, day_delta: 1 }],
}

describe('fmtRange with a calendar', () => {
  it('renders weekday + month name + era on full dates', () => {
    // FW 1, Deepwinter 1 is the epoch: weekday index 2 = Weft
    expect(fmtRange(
      { start_era_id: 'fw', start_year: 1, start_month: 1, start_day: 1 }, TALLY,
    )).toBe('from Weft, 1 Deepwinter, FW 1')
  })

  it('omits the weekday on intercalary days and partial dates', () => {
    expect(fmtRange(
      { start_era_id: 'fw', start_year: 1, start_month: 2, start_day: 1 }, TALLY,
    )).toBe('from 1 Midwinter Rest, FW 1')
    expect(fmtRange({ start_era_id: 'fw', start_year: 12, start_month: 3 }, TALLY))
      .toBe('from Harvest, FW 12')
    expect(fmtRange({ start_era_id: 'dy', start_year: 40 }, TALLY)).toBe('from DY 40')
  })

  it('falls back to numerics without a calendar or on stale era ids', () => {
    expect(fmtRange({ start_year: 521, start_month: 4 })).toBe('from 521-4')
    expect(fmtRange({ start_era_id: 'gone', start_year: 3 }, TALLY)).toBe('from 3')
  })

  it('formats full ranges', () => {
    expect(fmtRange({
      start_era_id: 'fw', start_year: 1, end_era_id: 'fw', end_year: 2,
    }, TALLY)).toBe('FW 1 – FW 2')
  })
})

describe('fmtConvertedStart', () => {
  it('converts through the day-axis keeping precision', () => {
    const decimal: StoredCalendarDef = {
      id: 'decimal',
      anchor_day_offset: 0, epoch_weekday: 0,
      eras: [{ id: 'at', position: 0, name: 'Age of Turns', abbreviation: 'AT',
               year_count: null, counts_backward: false }],
      months: [{ position: 0, name: 'Turn', day_count: 10, is_intercalary: false }],
      weekdays: [], leap_rules: [],
    }
    // FW 1 Deepwinter 11 = world-day 10 -> AT year 2, day 1
    expect(fmtConvertedStart(TALLY, decimal, {
      start_era_id: 'fw', start_year: 1, start_month: 1, start_day: 11,
    })).toBe('1 Turn, AT 2')
    // FW 1 has world-days 0 to 60; its middle, 30, is the first day of AT 4
    expect(fmtConvertedStart(TALLY, decimal, {
      start_era_id: 'fw', start_year: 1,
    })).toBe('AT 4')
    expect(fmtConvertedStart(TALLY, decimal, {})).toBeNull()
  })

  const year = (abbreviation: string, days: number[]): StoredCalendarDef => ({
    id: abbreviation, anchor_day_offset: 0, epoch_weekday: 0,
    eras: [{ id: abbreviation, position: 0, name: abbreviation, abbreviation,
             year_count: null, counts_backward: false }],
    months: days.map((day_count, position) =>
      ({ position, name: `Month ${position + 1}`, day_count, is_intercalary: false })),
    weekdays: [], leap_rules: [],
  })
  const simple = year('CE', Array(12).fill(31))

  it('shows a year or a month as switching calendars would convert it', () => {
    const gregorian = {
      ...year('AD', [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]),
      leap_rules: [[4, 1], [100, -1], [400, 1]].map(([every_n_years, day_delta]) =>
        ({ every_n_years, month_position: 1, day_delta })),
    }
    const converted = (start_year: number, start_month?: number, start_day?: number) =>
      fmtConvertedStart(simple, gregorian, {
        start_era_id: 'CE', start_year, start_month, start_day,
      })
    // The same dates as in the backend's test_calendars_api.py
    expect(converted(1000)).toBe('AD 1018')
    expect(converted(919)).toBe('AD 936')
    expect(converted(1000, 6)).toBe('Month 12, AD 1018')
    expect(converted(919, 12, 31)).toBe('1 Month 1, AD 937')
  })

  it('takes the later of two days in the middle from the higher calendar id', () => {
    // The same ids and years as in the backend's test_calendar_dates.py
    const lower = '9fffffff-0000-4000-8000-000000000000'
    const higher = 'a0000000-0000-4000-8000-000000000000'
    const halfAYearLater = { ...year('LY', Array(12).fill(31)), anchor_day_offset: 186 }
    const cases: [string, string, number][] = [[lower, higher, 999], [higher, lower, 1000]]
    for (const [id, laterId, there] of cases) {
      const from = { ...simple, id }
      const to = { ...halfAYearLater, id: laterId }
      expect(fmtConvertedStart(from, to, { start_era_id: 'CE', start_year: 1000 }))
        .toBe(`LY ${there}`)
      expect(fmtConvertedStart(to, from, { start_era_id: 'LY', start_year: there }))
        .toBe('CE 1000')
    }
  })
})

describe('drafts', () => {
  it('round-trips era ids through draft strings', () => {
    const draft = dateDraftFrom({
      start_era_id: 'fw', start_year: 12, start_month: 3, start_day: null,
      end_era_id: null, end_year: null, end_month: null, end_day: null,
    })
    expect(draft).toEqual({
      se: 'fw', sy: '12', sm: '3', sd: '', ee: '', ey: '', em: '', ed: '',
    })
    expect(dateDraftToCreate(draft)).toEqual({
      start_era_id: 'fw', start_year: 12, start_month: 3, start_day: undefined,
      end_era_id: undefined, end_year: undefined, end_month: undefined,
      end_day: undefined,
    })
    expect(dateDraftToPatch(draft)).toEqual({
      start_era_id: 'fw', start_year: 12, start_month: 3, start_day: null,
      end_era_id: null, end_year: null, end_month: null, end_day: null,
    })
  })

  it('datesAreValid guards numerics only (era ids are selects)', () => {
    expect(datesAreValid({ ...EMPTY_DATES, se: 'fw', sy: '12' })).toBe(true)
    expect(datesAreValid({ ...EMPTY_DATES, sy: 'abc' })).toBe(false)
  })
})

describe('dateSideError', () => {
  it('flags leap-aware day overflows and incomplete hierarchies inline', () => {
    expect(dateSideError(TALLY, { ...EMPTY_DATES, se: 'fw', sy: '4', sm: '2', sd: '2' }, 'start'))
      .toMatch(/Midwinter Rest has 1 day in that year/)
    expect(dateSideError(TALLY, { ...EMPTY_DATES, se: 'fw', sy: '5', sm: '2', sd: '2' }, 'start'))
      .toBeNull() // leap year: Midwinter Rest has 2 days
    expect(dateSideError(TALLY, { ...EMPTY_DATES, se: 'fw' }, 'start'))
      .toMatch(/needs a year/)
    expect(dateSideError(TALLY, { ...EMPTY_DATES, sy: '5' }, 'start'))
      .toMatch(/needs an era/)
    expect(dateSideError(TALLY, EMPTY_DATES, 'start')).toBeNull()
  })
})

describe('axisYear and fmtAxisYear', () => {
  it('count straight through the eras, and back again', () => {
    const last = axisYear(TALLY, 'dy', 1)!
    const first = axisYear(TALLY, 'fw', 1)!
    expect(first - last).toBe(1)
    expect(fmtAxisYear(TALLY, last)).toBe('DY 1')
    expect(fmtAxisYear(TALLY, last - 9)).toBe('DY 10')
    expect(fmtAxisYear(TALLY, first + 299)).toBe('FW 300')
  })

  it('are null for no year, an unknown era, and years the calendar never reaches', () => {
    expect(axisYear(TALLY, 'fw', null)).toBeNull()
    expect(axisYear(TALLY, null, 5)).toBeNull()
    expect(axisYear(TALLY, 'gone', 5)).toBeNull()
    expect(fmtAxisYear(TALLY, axisYear(TALLY, 'fw', 300)! + 1)).toBeNull()
  })
})
