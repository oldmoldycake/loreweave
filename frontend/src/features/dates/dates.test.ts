import { describe, expect, it } from 'vitest'
import {
  dateDraftFrom,
  dateDraftToCreate,
  dateDraftToPatch,
  datesAreValid,
  EMPTY_DATES,
  fmtRange,
} from './dates'

describe('fmtRange', () => {
  it('formats full, partial, start-only and end-only ranges', () => {
    expect(fmtRange({ start_year: 521, start_month: 4, start_day: null,
      end_year: 521, end_month: 5, end_day: null })).toBe('521-4 – 521-5')
    expect(fmtRange({ start_year: 0 })).toBe('from 0')
    expect(fmtRange({ end_year: 538 })).toBe('until 538')
    expect(fmtRange({})).toBe('')
  })
})

describe('drafts', () => {
  it('round-trips server parts into input strings', () => {
    const draft = dateDraftFrom({ start_year: 521, start_month: 4, start_day: null,
      end_year: null, end_month: null, end_day: null })
    expect(draft).toEqual({ sy: '521', sm: '4', sd: '', ey: '', em: '', ed: '' })
  })

  it('create payloads omit blanks; patch payloads null them (clear)', () => {
    const draft = { ...EMPTY_DATES, sy: '521', sm: '4' }
    expect(dateDraftToCreate(draft)).toEqual({
      start_year: 521, start_month: 4, start_day: undefined,
      end_year: undefined, end_month: undefined, end_day: undefined,
    })
    expect(dateDraftToPatch(draft)).toEqual({
      start_year: 521, start_month: 4, start_day: null,
      end_year: null, end_month: null, end_day: null,
    })
  })
})

describe('datesAreValid', () => {
  it('accepts blanks and numbers, rejects NaN typos (null-clear hazard)', () => {
    expect(datesAreValid(EMPTY_DATES)).toBe(true)
    expect(datesAreValid({ ...EMPTY_DATES, sy: '-100' })).toBe(true)
    expect(datesAreValid({ ...EMPTY_DATES, sy: 'abc' })).toBe(false)
  })
})
