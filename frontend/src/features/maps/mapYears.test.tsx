import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import type { CalendarDef } from '../calendars/engine'
import type { DateParts } from '../dates/dates'
import { isThere, mapYears, useMapYear, yearSpan, type YearSpan } from './mapYears'

const era = (id: string, position: number, year_count: number | null, counts_backward = false) => ({
  ...{ id, position, name: id, abbreviation: id.toUpperCase() },
  ...{ year_count, counts_backward },
})
const CAL: CalendarDef = {
  anchor_day_offset: 0,
  epoch_weekday: 0,
  eras: [era('be', 0, null, true), era('ce', 1, null)],
  months: [{ position: 0, name: 'First', day_count: 31, is_intercalary: false }],
  weekdays: [],
  leap_rules: [],
}
// Twenty years in all: 1–10 of one age, 1–10 of the next.
const SHORT: CalendarDef = { ...CAL, eras: [era('fa', 0, 10), era('sa', 1, 10)] }

type Dated = DateParts & { id: string }

const span = (from: number | null, to: number | null): YearSpan => ({ from, to })

describe('yearSpan', () => {
  it('counts straight through the eras', () => {
    const parts = { start_era_id: 'be', start_year: 1, end_era_id: 'ce', end_year: 1 }
    const { from, to } = yearSpan(parts, CAL)
    expect(to! - from!).toBe(1)
  })

  it('leaves a side open without a year, or with an era the calendar lacks', () => {
    expect(yearSpan({}, CAL)).toEqual(span(null, null))
    expect(yearSpan({ start_era_id: 'gone', start_year: 3 }, CAL)).toEqual(span(null, null))
  })
})

describe('isThere', () => {
  it('includes the first and the last year', () => {
    const there = [199, 200, 300, 301].map((year) => isThere(span(200, 300), year))
    expect(there).toEqual([false, true, true, false])
  })

  it('treats an empty side as open', () => {
    expect(isThere(span(null, 300), -5000)).toBe(true)
    expect(isThere(span(200, null), 5000)).toBe(true)
    expect(isThere(span(null, null), 0)).toBe(true)
  })
})

describe('mapYears', () => {
  it('runs from the year before the first change to the last change', () => {
    // The second region takes over the year after the first one ends.
    expect(mapYears([span(200, 300), span(301, null), span(null, null)], CAL)).toEqual({
      min: 199,
      max: 301,
      changes: [200, 301],
    })
  })

  it('has nothing to pick when nothing changes', () => {
    expect(mapYears([], CAL)).toBeNull()
    expect(mapYears([span(null, null)], CAL)).toBeNull()
  })

  it('stays inside the calendar', () => {
    const first = yearSpan({ start_era_id: 'fa', start_year: 1 }, SHORT).from!
    const last = yearSpan({ end_era_id: 'sa', end_year: 10 }, SHORT).to!
    // There from the first year to the last: never a year without it.
    expect(mapYears([span(first, last)], SHORT)).toBeNull()
    expect(mapYears([span(first, last - 5)], SHORT)).toEqual({
      ...{ min: last - 5, max: last - 4, changes: [last - 4] },
    })
  })
})

describe('useMapYear', () => {
  const ce = (id: string, start: number | null, end: number | null): Dated => ({
    ...{ id, start_era_id: start === null ? null : 'ce', start_year: start },
    ...{ end_era_id: end === null ? null : 'ce', end_year: end },
  })
  const OLD = ce('old', 200, 300)
  const NEW = ce('new', 301, null)
  const ALWAYS = ce('always', null, null)
  const features = [OLD, NEW, ALWAYS]

  function setup(props: Partial<Parameters<typeof useMapYear>[0]> = {}, state?: unknown) {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={[{ pathname: '/', state }]}>{children}</MemoryRouter>
    )
    const { result } = renderHook(
      () => useMapYear({ features, calendar: CAL, latest: true, focusId: null, ...props }),
      { wrapper },
    )
    return { result, ids: () => result.current.shown.map((f) => f.id) }
  }

  it('starts readers at the end, and editors with everything', () => {
    expect(setup().ids()).toEqual(['new', 'always'])
    expect(setup({ latest: false }).ids()).toEqual(['old', 'new', 'always'])
  })

  it('follows the year that is picked', () => {
    const { result, ids } = setup()
    act(() => result.current.setYear(result.current.year! - 1))
    expect(ids()).toEqual(['old', 'always'])
    act(() => result.current.setYear(null))
    expect(ids()).toEqual(['old', 'new', 'always'])
  })

  it('starts in a year that has the feature the page was opened for', () => {
    expect(setup({ focusId: 'old' }).ids()).toEqual(['old', 'always'])
    expect(setup({ focusId: 'new' }).ids()).toEqual(['new', 'always'])
    expect(setup({ focusId: 'gone' }).ids()).toEqual(['new', 'always'])
  })

  it('keeps the year picked on the map before this one', () => {
    const { result } = setup()
    const before = result.current.year! - 50
    expect(setup({}, { year: before }).ids()).toEqual(['old', 'always'])
    expect(setup({}, { year: null }).ids()).toEqual(['old', 'new', 'always'])
  })

  it('shows everything without a calendar, or without dates', () => {
    const { result, ids } = setup({ calendar: null })
    expect(result.current.years).toBeNull()
    expect(ids()).toEqual(['old', 'new', 'always'])
    const undated = setup({ features: [ALWAYS] }, { year: 5 })
    expect(undated.result.current.year).toBeNull()
    expect(undated.ids()).toEqual(['always'])
  })
})
