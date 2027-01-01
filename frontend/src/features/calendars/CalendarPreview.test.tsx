import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import CalendarPreview from './CalendarPreview'
import type { CalendarDraft } from './calendarDraft'

/** A forward epoch preceded by a count-down era, two uneven months, a weekly
 * cycle, and a leap rule that adds a day to the second month every 4 years. */
const MULTI_ERA: CalendarDraft = {
  name: 'Imperial Reckoning',
  description: '',
  anchorDayOffset: '0',
  epochWeekday: '0',
  eras: [
    { id: 'e0', name: 'Before Epoch', abbreviation: 'BE', yearCount: '', countsBackward: true },
    { id: 'e1', name: 'Common Epoch', abbreviation: 'CE', yearCount: '', countsBackward: false },
  ],
  months: [
    { id: null, name: 'Frostmoon', dayCount: '30', isIntercalary: false },
    { id: null, name: 'Suntide', dayCount: '31', isIntercalary: false },
  ],
  weekdays: ['Oneday', 'Twoday'],
  rules: [{ everyN: '4', monthIndex: '1', dayDelta: '1' }],
}

const strip = () => within(screen.getByRole('list', { name: 'Month lengths' }))

describe('CalendarPreview — engine-computed panel', () => {
  it('renders the sample date, month strip, and leap line for a multi-era draft', () => {
    render(<CalendarPreview draft={MULTI_ERA} />)

    // Sample date: engine converts anchor + half a base year (world day 30)
    // back to Suntide 1, Year 1 CE, landing on Oneday.
    expect(screen.getByText('Oneday, Suntide 1, Year 1 CE')).toBeInTheDocument()

    // One strip segment per month, labelled with its day count.
    const segments = strip().getAllByRole('listitem')
    expect(segments).toHaveLength(2)
    expect(segments[0]).toHaveAccessibleName('Frostmoon: 30 days')
    expect(segments[1]).toHaveAccessibleName('Suntide: 31 days')
    // Uneven months => proportional widths (31/61 wider than 30/61).
    expect(segments[0].style.width).toBe(`${(30 / 61) * 100}%`)
    expect(segments[1].style.width).toBe(`${(31 / 61) * 100}%`)

    // Base year length and the leap example.
    expect(screen.getByText('61 days per year')).toBeInTheDocument()
    expect(
      screen.getByText('Year 4 CE is a leap year: +1 day in Suntide.'),
    ).toBeInTheDocument()
  })

  it('marks intercalary months distinctly in the strip', () => {
    const draft: CalendarDraft = {
      ...MULTI_ERA,
      months: [
        { id: null, name: 'Frostmoon', dayCount: '30', isIntercalary: false },
        { id: null, name: 'Midwinter Feast', dayCount: '1', isIntercalary: true },
      ],
      rules: [],
    }
    render(<CalendarPreview draft={draft} />)
    const segments = strip().getAllByRole('listitem')
    expect(segments[1]).toHaveAccessibleName('Midwinter Feast: 1 day, intercalary')
    // Intercalary treatment is dashed (type-color-free), distinct from solids.
    expect(segments[1].className).toContain('border-dashed')
    expect(segments[0].className).not.toContain('border-dashed')
  })

  it('says "1 day" for a year of a single day', () => {
    const festival = { id: null, name: 'Festival', dayCount: '1', isIntercalary: false }
    render(<CalendarPreview draft={{ ...MULTI_ERA, months: [festival], rules: [] }} />)
    expect(screen.getByText('1 day per year')).toBeInTheDocument()
  })

  it('shows only the plain year length when there are no leap rules', () => {
    const draft: CalendarDraft = { ...MULTI_ERA, rules: [] }
    render(<CalendarPreview draft={draft} />)
    expect(screen.getByText('61 days per year')).toBeInTheDocument()
    expect(screen.queryByText(/leap year/i)).toBeNull()
  })
})

describe('CalendarPreview — count-down era truth (T4.1 review case)', () => {
  it('names the engine-true displayed year, not a naive multiple of the cycle', () => {
    // First leap-affected AXIS year is 4, but that axis year lands in the
    // third era (past a 2-year count-down era and a 3-year era), where the
    // DISPLAYED year is 1 — not 4. The engine conversion must win.
    const draft: CalendarDraft = {
      name: 'Reckoning of Ages',
      description: '',
      anchorDayOffset: '0',
      epochWeekday: '0',
      eras: [
        { id: null, name: 'Before Reckoning', abbreviation: 'BR', yearCount: '2', countsBackward: true },
        { id: null, name: 'First Age', abbreviation: 'FA', yearCount: '3', countsBackward: false },
        { id: null, name: 'Third Age', abbreviation: 'TA', yearCount: '', countsBackward: false },
      ],
      months: [
        { id: null, name: 'Emberfall', dayCount: '30', isIntercalary: false },
        { id: null, name: 'Deepwinter', dayCount: '30', isIntercalary: false },
      ],
      weekdays: [],
      rules: [{ everyN: '4', monthIndex: '0', dayDelta: '1' }],
    }
    render(<CalendarPreview draft={draft} />)
    expect(
      screen.getByText('Year 1 TA is a leap year: +1 day in Emberfall.'),
    ).toBeInTheDocument()
    // The naive (wrong) reading would print the axis year 4 as the year.
    expect(screen.queryByText(/Year 4/)).toBeNull()
  })
})

describe('CalendarPreview — invalid draft', () => {
  it('shows a quiet placeholder when the draft has no months', () => {
    const draft: CalendarDraft = { ...MULTI_ERA, months: [] }
    render(<CalendarPreview draft={draft} />)
    expect(
      screen.getByText(/add at least one era and one month/i),
    ).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Month lengths' })).toBeNull()
    expect(screen.queryByText(/days per year/)).toBeNull()
  })

  it('shows the placeholder when a numeric field is mistyped', () => {
    const draft: CalendarDraft = {
      ...MULTI_ERA,
      months: [{ id: null, name: 'Frostmoon', dayCount: 'oops', isIntercalary: false }],
    }
    render(<CalendarPreview draft={draft} />)
    expect(
      screen.getByText(/add at least one era and one month/i),
    ).toBeInTheDocument()
  })
})
