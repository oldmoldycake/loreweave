import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import type { CalendarDef } from '../calendars/engine'
import { MapYearBar } from './MapYearBar'

const CAL: CalendarDef = {
  anchor_day_offset: 0,
  epoch_weekday: 0,
  eras: [
    { id: 'be', position: 0, name: 'Before', abbreviation: 'BE', year_count: null, counts_backward: true },
    { id: 'ce', position: 1, name: 'Common', abbreviation: 'CE', year_count: null, counts_backward: false },
  ],
  months: [{ position: 0, name: 'First', day_count: 31, is_intercalary: false }],
  weekdays: [],
  leap_rules: [],
}
const YEARS = { min: 199, max: 301, changes: [200, 301] }

function Bar({ start }: { start: number | null }) {
  const [year, setYear] = useState(start)
  return <MapYearBar calendar={CAL} years={YEARS} year={year} onChange={setYear} />
}
const slider = () => screen.getByRole('slider', { name: 'Year' })
const button = (name: string) => screen.getByRole('button', { name })

describe('MapYearBar', () => {
  it('names the year it is on, also for screen readers', () => {
    render(<Bar start={250} />)
    expect(screen.getByText('CE 250')).toBeInTheDocument()
    expect(slider()).toHaveAttribute('aria-valuetext', 'CE 250')
  })

  it('moves a year at a time with the arrow keys', async () => {
    render(<Bar start={250} />)
    slider().focus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowLeft}')
    expect(screen.getByText('CE 251')).toBeInTheDocument()
  })

  it('jumps from change to change, and stops at both ends', () => {
    render(<Bar start={250} />)
    fireEvent.click(button('Next change'))
    expect(screen.getByText('CE 301')).toBeInTheDocument()
    expect(button('Next change')).toBeDisabled()
    fireEvent.click(button('Previous change'))
    expect(screen.getByText('CE 200')).toBeInTheDocument()
    // One more, to see the map before any of it.
    fireEvent.click(button('Previous change'))
    expect(screen.getByText('CE 199')).toBeInTheDocument()
    expect(button('Previous change')).toBeDisabled()
  })

  it('switches between one year and all of them', () => {
    render(<Bar start={null} />)
    expect(screen.queryByRole('slider')).toBeNull()
    fireEvent.click(button('Show one year'))
    expect(screen.getByText('CE 301')).toBeInTheDocument()
    fireEvent.click(button('Show all'))
    expect(screen.queryByRole('slider')).toBeNull()
  })

  it('makes room for a year from another map', () => {
    render(<Bar start={500} />)
    expect(slider()).toHaveAttribute('max', '500')
    fireEvent.click(button('Previous change'))
    expect(screen.getByText('CE 301')).toBeInTheDocument()
  })
})
