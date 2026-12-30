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

describe('DateRangeFields — no calendar (numeric fallback)', () => {
  it('groups the controls into From/To fieldsets carrying legend + testid', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={null} />)
    const from = screen.getByTestId('date-start')
    const to = screen.getByTestId('date-end')
    expect(from.tagName).toBe('FIELDSET')
    expect(to.tagName).toBe('FIELDSET')
    // The <legend> names the group (fieldset -> role="group").
    expect(within(from).getByText('From')).toBeInTheDocument()
    expect(within(to).getByText('To')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'From' })).toBe(from)
    expect(screen.getByRole('group', { name: 'To' })).toBe(to)
  })

  it('names Year/Month/Day by a visible Label only, scoped per group', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={null} />)
    const from = within(screen.getByTestId('date-start'))
    const to = within(screen.getByTestId('date-end'))
    for (const label of ['Year', 'Month', 'Day']) {
      expect(from.getByLabelText(label)).toBeInTheDocument()
      expect(to.getByLabelText(label)).toBeInTheDocument()
    }
  })

  it('drops the old duplicated aria-label names (Label-only naming after the consolidation)', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={null} />)
    for (const name of ['start year', 'start month', 'start day', 'end year', 'end month', 'end day']) {
      expect(screen.queryByLabelText(name)).toBeNull()
    }
  })

  it('links each visible Label to its control via htmlFor, styled by the Label primitive', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={null} />)
    const startYear = within(screen.getByTestId('date-start')).getByLabelText('Year')
    const label = document.querySelector(`label[for="${startYear.id}"]`)
    expect(label?.textContent).toBe('Year')
    // The shared <Label> primitive, not the old bespoke text-xs micro-label.
    expect(label?.className).toContain('text-ink-muted')
    expect(label?.className).toContain('font-display')
  })

  it('renders one shared help line serving both groups', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={null} />)
    expect(screen.getAllByText(/leave blank for unknown/i)).toHaveLength(1)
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

describe('DateRangeFields — what is no number', () => {
  it.each([null, CALENDAR])('is marked, with the reason', (calendar) => {
    render(
      <DateRangeFields
        dates={{ ...EMPTY_DATES, sy: 'abc', ey: '12' }}
        onChange={vi.fn()}
        calendar={calendar}
        notNumbers="Only numbers, please"
      />,
    )
    const from = within(screen.getByRole('group', { name: 'From' }))
    expect(from.getByLabelText('Year')).toBeInvalid()
    expect(from.getByLabelText('Year')).toHaveAccessibleDescription('Only numbers, please')
    expect(from.getByLabelText('Day')).toBeValid()
    expect(within(screen.getByRole('group', { name: 'To' })).getByLabelText('Year')).toBeValid()
  })

  it('stays unmarked if the form says it itself', () => {
    render(
      <DateRangeFields
        dates={{ ...EMPTY_DATES, sy: 'abc' }}
        onChange={vi.fn()}
        calendar={null}
      />,
    )
    expect(within(screen.getByTestId('date-start')).getByLabelText('Year')).toBeValid()
  })
})

describe('DateRangeFields — calendar loaded (era/month selects)', () => {
  it('adds the Era column and Month select, Label-named and scoped per group', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={CALENDAR} />)
    const from = within(screen.getByTestId('date-start'))
    const to = within(screen.getByTestId('date-end'))
    for (const label of ['Era', 'Year', 'Month', 'Day']) {
      expect(from.getByLabelText(label)).toBeInTheDocument()
      expect(to.getByLabelText(label)).toBeInTheDocument()
    }
  })

  it('drops the old duplicated aria-label names (Label-only naming after the consolidation)', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={CALENDAR} />)
    for (const name of ['start era', 'start month', 'end era', 'end month']) {
      expect(screen.queryByLabelText(name)).toBeNull()
    }
  })

  it('links each visible Era/Year/Month/Day Label to its control via htmlFor', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={CALENDAR} />)
    for (const testid of ['date-start', 'date-end'] as const) {
      const group = within(screen.getByTestId(testid))
      for (const label of ['Era', 'Year', 'Month', 'Day']) {
        const control = group.getByLabelText(label)
        expect(document.querySelector(`label[for="${control.id}"]`)?.textContent).toBe(label)
      }
    }
  })

  it('resolves the same Label text to a distinct control in each group', () => {
    render(<DateRangeFields dates={EMPTY_DATES} onChange={vi.fn()} calendar={CALENDAR} />)
    const start = within(screen.getByTestId('date-start'))
    const end = within(screen.getByTestId('date-end'))
    expect(start.getByLabelText('Era')).not.toBe(end.getByLabelText('Era'))
    expect(start.getByLabelText('Year')).not.toBe(end.getByLabelText('Year'))
  })
})
