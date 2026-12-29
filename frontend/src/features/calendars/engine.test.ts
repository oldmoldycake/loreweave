import { describe, expect, it } from 'vitest'
import { CALENDAR_FIXTURES, type FixtureCalendar } from './engine.golden'
import {
  type CalendarDef,
  earliestWorldDay,
  fromWorldDay,
  startSortKey,
  toWorldDay,
  validateDate,
  weekdayOf,
} from './engine'

function defFromFixture(f: FixtureCalendar): CalendarDef {
  return {
    anchor_day_offset: f.anchor_day_offset,
    epoch_weekday: f.epoch_weekday,
    eras: f.eras.map((e, i) => ({ id: `era-${i}`, position: i, ...e })),
    months: f.months.map(([name, day_count, is_intercalary], i) => ({
      position: i, name, day_count, is_intercalary,
    })),
    weekdays: f.weekdays,
    leap_rules: f.leap_rules.map(([every_n_years, month_position, day_delta]) => ({
      every_n_years, month_position, day_delta,
    })),
  }
}

const GREGORIAN = defFromFixture(CALENDAR_FIXTURES.calendars.gregorian)
const TALLY = defFromFixture(CALENDAR_FIXTURES.calendars.tally)

/** Seeded PRNG (mulberry32) — deterministic property tests, no new deps. */
function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('golden values (mirrored from the backend suite)', () => {
  for (const [name, cal] of [['gregorian', GREGORIAN], ['tally', TALLY]] as const) {
    it(`matches ${name}`, () => {
      const posByAbbr = new Map(cal.eras.map((e) => [e.abbreviation, e.position]))
      for (const [abbr, year, month, day, wd, weekday] of CALENDAR_FIXTURES.golden[name]) {
        const eraPos = posByAbbr.get(abbr)!
        expect(toWorldDay(cal, eraPos, year, month - 1, day)).toBe(wd)
        expect(fromWorldDay(cal, wd)).toEqual([eraPos, year, month - 1, day])
        expect(weekdayOf(cal, wd)).toBe(weekday)
      }
    })
  }
})

describe('properties', () => {
  it('successor is +1 world day across eras, leap years, intercalary months', () => {
    for (const cal of [GREGORIAN, TALLY]) {
      for (let wd = -800; wd < 800; wd++) {
        const [e, y, m, d] = fromWorldDay(cal, wd)
        expect(toWorldDay(cal, e, y, m, d)).toBe(wd)
      }
    }
  })

  it('random round-trips (seeded)', () => {
    const rnd = mulberry32(20260717)
    for (let i = 0; i < 300; i++) {
      const cal = rnd() < 0.5 ? GREGORIAN : TALLY
      const wd = Math.floor(rnd() * 400000) - 200000
      const [e, y, m, d] = fromWorldDay(cal, wd)
      expect(toWorldDay(cal, e, y, m, d)).toBe(wd)
    }
  })
})

describe('validateDate', () => {
  it('leap-aware day bounds with specific messages', () => {
    expect(validateDate(TALLY, 1, 5, 5, 3)).toBeNull() // leap year: 3 days
    expect(validateDate(TALLY, 1, 6, 5, 3)).toMatch(/Feast of the Loom has 2 days/)
    expect(validateDate(TALLY, 9, 1)).toMatch(/unknown era/)
    expect(validateDate(TALLY, 1, 1, 8)).toMatch(/unknown month/)
    expect(validateDate(TALLY, 1, 301)).toMatch(/First Weave has only 300 years/)
    expect(validateDate(TALLY, 1, 0)).toMatch(/1 or greater/)
    const oneDay = {
      ...TALLY,
      eras: [{ ...TALLY.eras[1], position: 0, name: 'Age', year_count: 1, counts_backward: false }],
      months: [{ ...TALLY.months[0], position: 0, name: 'Festival', day_count: 1 }],
      leap_rules: [],
    }
    expect(validateDate(oneDay, 0, 2)).toBe('Age has only 1 year')
    expect(validateDate(oneDay, 0, 1, 0, 2)).toBe('Festival has 1 day in that year')
  })
})

describe('startSortKey (mirrors backend dates.start_sort_key)', () => {
  it('partials sort earliest-but-before-specific; undated last; eras order', () => {
    const k = (era: string | null, y: number | null, m: number | null, d: number | null) =>
      startSortKey(TALLY, era, y, m, d)
    const lt = (a: number[], b: number[]) => {
      for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] < b[i]
      return false
    }
    expect(lt(k('era-1', 5, null, null), k('era-1', 5, 1, 1))).toBe(true)
    expect(lt(k('era-0', 40, null, null), k('era-0', 1, null, null))).toBe(true) // backward
    expect(lt(k('era-0', 1, 8, 30), k('era-1', 1, 1, 1))).toBe(true) // era boundary
    expect(lt(k('era-2', 1, 1, 1), k(null, null, null, null))).toBe(true) // undated last
    expect(earliestWorldDay(TALLY, 1, 5)).toBe(toWorldDay(TALLY, 1, 5, 0, 1))
  })
})
