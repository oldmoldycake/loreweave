import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { CalendarDef } from '../calendars/engine'
import DateRangeFields from './DateRangeFields'
import { EMPTY_DATES } from './dates'

const CALENDAR: CalendarDef = {
  anchor_day_offset: 0,
  epoch_weekday: 0,
  eras: [
    { id: 'era-1', position: 0, name: 'First Age', abbreviation: 'FA', year_count: null, counts_backward: false },
  ],
  months: [
    { position: 0, name: 'Firstmonth', day_count: 30, is_intercalary: false },
    { position: 1, name: 'Secondmonth', day_count: 30, is_intercalary: false },
  ],
  weekdays: ['Oneday', 'Twoday'],
  leap_rules: [],
}

/** Direct HTML-contract check: a <label for> pointing at this element's id,
 * independent of testing-library's own label resolution (exercised
 * separately below via getByLabelText). */
function labelTextFor(el: HTMLElement): string | null {
  if (!el.id) return null
  return document.querySelector(`label[for="${el.id}"]`)?.textContent ?? null
}

describe('DateRangeFields — no calendar (numeric fallback)', () => {
  it('keeps existing aria-label queries resolving unambiguously', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={null} />)
    expect(screen.getByLabelText('start year')).toBeInTheDocument()
    expect(screen.getByLabelText('start month')).toBeInTheDocument()
    expect(screen.getByLabelText('start day')).toBeInTheDocument()
    expect(screen.getByLabelText('end year')).toBeInTheDocument()
    expect(screen.getByLabelText('end month')).toBeInTheDocument()
    expect(screen.getByLabelText('end day')).toBeInTheDocument()
  })

  it('links a visible Year/Month/Day label above each control via htmlFor', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={null} />)
    const startYear = screen.getByLabelText('start year')
    const startMonth = screen.getByLabelText('start month')
    const startDay = screen.getByLabelText('start day')
    const endYear = screen.getByLabelText('end year')
    const endMonth = screen.getByLabelText('end month')
    const endDay = screen.getByLabelText('end day')

    expect(labelTextFor(startYear)).toBe('Year')
    expect(labelTextFor(startMonth)).toBe('Month')
    expect(labelTextFor(startDay)).toBe('Day')
    expect(labelTextFor(endYear)).toBe('Year')
    expect(labelTextFor(endMonth)).toBe('Month')
    expect(labelTextFor(endDay)).toBe('Day')

    const label = document.querySelector(`label[for="${startYear.id}"]`)
    expect(label?.className).toContain('text-xs')
    expect(label?.className).toContain('text-ink-muted')
  })

  it('resolves the new visible label through getByLabelText, scoped per side', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={null} />)
    const startSide = screen.getByTestId('date-start')
    const endSide = screen.getByTestId('date-end')
    // /^year/i only matches the visible "Year" label — the aria-label
    // ("start year"/"end year") does not start with "year".
    expect(within(startSide).getByLabelText(/^year/i)).toBe(screen.getByLabelText('start year'))
    expect(within(endSide).getByLabelText(/^year/i)).toBe(screen.getByLabelText('end year'))
  })

  it('does not introduce duplicate DOM ids across two mounted instances', () => {
    render(
      <>
        <DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={null} />
        <DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={null} />
      </>,
    )
    const ids = Array.from(document.querySelectorAll('[id]')).map((el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('DateRangeFields — calendar loaded (era/month selects)', () => {
  it('keeps existing aria-label queries resolving unambiguously', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={CALENDAR} />)
    expect(screen.getByLabelText('start era')).toBeInTheDocument()
    expect(screen.getByLabelText('start month')).toBeInTheDocument()
    expect(screen.getByLabelText('end era')).toBeInTheDocument()
    expect(screen.getByLabelText('end month')).toBeInTheDocument()
  })

  it('links visible Era/Year/Month/Day labels above each control via htmlFor', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={CALENDAR} />)
    expect(labelTextFor(screen.getByLabelText('start era'))).toBe('Era')
    expect(labelTextFor(screen.getByLabelText('start year'))).toBe('Year')
    expect(labelTextFor(screen.getByLabelText('start month'))).toBe('Month')
    expect(labelTextFor(screen.getByLabelText('start day'))).toBe('Day')
    expect(labelTextFor(screen.getByLabelText('end era'))).toBe('Era')
    expect(labelTextFor(screen.getByLabelText('end year'))).toBe('Year')
    expect(labelTextFor(screen.getByLabelText('end month'))).toBe('Month')
    expect(labelTextFor(screen.getByLabelText('end day'))).toBe('Day')
  })

  it('resolves getByLabelText(/era/i) and /^year/i scoped per side, disambiguated from the other side', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={CALENDAR} />)
    const startSide = screen.getByTestId('date-start')
    const endSide = screen.getByTestId('date-end')

    expect(within(startSide).getByLabelText(/era/i)).toBe(screen.getByLabelText('start era'))
    expect(within(endSide).getByLabelText(/era/i)).toBe(screen.getByLabelText('end era'))
    expect(within(startSide).getByLabelText(/^year/i)).toBe(screen.getByLabelText('start year'))
    expect(within(endSide).getByLabelText(/^year/i)).toBe(screen.getByLabelText('end year'))
  })
})
