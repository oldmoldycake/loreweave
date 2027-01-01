import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CalendarEditor from './CalendarEditor'
import type { CalendarDraft } from './calendarDraft'

const DRAFT: CalendarDraft = {
  name: 'Imperial Reckoning',
  description: 'The realm standard',
  anchorDayOffset: '0',
  epochWeekday: '0',
  eras: [
    { id: 'e0', name: 'Before Epoch', abbreviation: 'BE', yearCount: '', countsBackward: true },
    { id: 'e1', name: 'Common Epoch', abbreviation: 'CE', yearCount: '', countsBackward: false },
  ],
  months: [
    { id: 'm0', name: 'Frostmoon', dayCount: '30', isIntercalary: false },
    { id: 'm1', name: 'Suntide', dayCount: '31', isIntercalary: false },
  ],
  weekdays: ['Oneday', 'Twoday'],
  rules: [{ everyN: '4', monthIndex: '1', dayDelta: '1' }],
}

function renderEditor(overrides: Partial<Parameters<typeof CalendarEditor>[0]> = {}) {
  const onChange = vi.fn()
  const onCancel = vi.fn()
  render(
    <CalendarEditor
      draft={DRAFT}
      onChange={onChange}
      onSubmit={vi.fn()}
      onCancel={onCancel}
      submitLabel="Save calendar"
      error={null}
      pending={false}
      {...overrides}
    />,
  )
  return { onChange, onCancel }
}

describe('CalendarEditor — structure', () => {
  it('groups the builder into the four named SectionRule headings', () => {
    renderEditor()
    for (const name of ['Eras', 'Months', 'Weekdays', 'Leap rules']) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument()
    }
  })

  it('names the identity fields by a unique visible Label associated via htmlFor', () => {
    renderEditor()
    for (const label of ['Calendar name', 'Description', 'Shared-timeline day']) {
      const control = screen.getByLabelText(label)
      expect(document.querySelector(`label[for="${control.id}"]`)?.textContent).toBe(label)
    }
    expect(screen.getByLabelText('Calendar name')).toHaveValue('Imperial Reckoning')
  })

  it('gives every repeated row a group so compact labels stay disambiguated', () => {
    renderEditor()
    const era1 = within(screen.getByRole('group', { name: 'Era 1' }))
    for (const label of ['Name', 'Short form', 'Length (years)']) {
      expect(era1.getByLabelText(label)).toBeInTheDocument()
    }
    expect(era1.getByLabelText('Name')).toHaveValue('Before Epoch')

    const month2 = within(screen.getByRole('group', { name: 'Month 2' }))
    expect(month2.getByLabelText('Name')).toHaveValue('Suntide')
    expect(month2.getByLabelText('Days')).toHaveValue('31')
  })

  it('lays leap-rule rows out as labeled grid cells (no mad-libs sentence)', () => {
    renderEditor()
    const rule = within(screen.getByRole('group', { name: 'Leap rule 1' }))
    expect(rule.getByLabelText('Every (years)')).toHaveValue('4')
    expect(rule.getByLabelText('Days added')).toHaveValue('1')
    // Month is a Select (a labeled combobox), associated by htmlFor.
    const month = rule.getByLabelText('Month')
    expect(document.querySelector(`label[for="${month.id}"]`)?.textContent).toBe('Month')
  })
})

describe('CalendarEditor — plain language', () => {
  it('drops the jargon copy the audit flagged', () => {
    renderEditor()
    for (const gone of [
      /anchor offset/i,
      /counts backward/i,
      /epoch falls on/i,
      /stack additively/i,
      /divides by N/i,
    ]) {
      expect(screen.queryByText(gone)).toBeNull()
    }
    // The old duplicated aria-label names are gone (Label-only naming).
    for (const name of ['calendar name', 'anchor day offset', 'era 1 counts backward']) {
      expect(screen.queryByLabelText(name)).toBeNull()
    }
  })

  it('explains each section with a plain-language help line', () => {
    renderEditor()
    expect(screen.getByText(/shared timeline that links every calendar/i)).toBeInTheDocument()
    expect(screen.getByText(/count its years down toward the epoch/i)).toBeInTheDocument()
    expect(screen.getByText(/outside the weekly cycle/i)).toBeInTheDocument()
    expect(screen.getByText(/picks up right where it paused/i)).toBeInTheDocument()
    expect(screen.getByText(/calendar's whole timeline/i)).toBeInTheDocument()
  })
})

describe('CalendarEditor — behavior preserved', () => {
  it('routes edits through onChange without mutating the draft', async () => {
    const { onChange } = renderEditor()
    const era1 = within(screen.getByRole('group', { name: 'Era 1' }))
    await userEvent.type(era1.getByLabelText('Short form'), 'X')
    expect(onChange).toHaveBeenCalled()
    const next = onChange.mock.calls.at(-1)![0] as CalendarDraft
    expect(next.eras[0].abbreviation).toBe('BEX')
    expect(DRAFT.eras[0].abbreviation).toBe('BE') // original untouched
  })

  it.each([
    ['Move month 2 earlier', ['Suntide', 'Frostmoon'], ['0']],
    ['Move month 1 later', ['Suntide', 'Frostmoon'], ['0']],
    ['Remove month 1', ['Suntide'], ['0']],
    ['Remove month 2', ['Frostmoon'], []],
  ])('%s: the leap rule goes with Suntide', async (button, months, ruleMonths) => {
    const { onChange } = renderEditor()
    await userEvent.click(screen.getByRole('button', { name: button }))
    const next = onChange.mock.calls.at(-1)![0] as CalendarDraft
    expect(next.months.map((m) => m.name)).toEqual(months)
    expect(next.rules.map((r) => r.monthIndex)).toEqual(ruleMonths)
  })

  it('keeps the first weekday when another one is removed', async () => {
    const { onChange } = renderEditor({ draft: { ...DRAFT, epochWeekday: '1' } })
    await userEvent.click(screen.getByRole('button', { name: 'Remove weekday 1' }))
    expect(onChange.mock.calls.at(-1)![0]).toMatchObject({
      weekdays: ['Twoday'], epochWeekday: '0',
    })
  })

  it('disables counts-down on every era but the earliest', () => {
    renderEditor()
    expect(
      within(screen.getByRole('group', { name: 'Era 1' })).getByRole('checkbox', {
        name: 'Years count down',
      }),
    ).not.toHaveAttribute('aria-disabled', 'true')
    expect(
      within(screen.getByRole('group', { name: 'Era 2' })).getByRole('checkbox', {
        name: 'Years count down',
      }),
    ).toHaveAttribute('aria-disabled', 'true')
  })

  it('mints unique DOM ids for every field', () => {
    renderEditor()
    const ids = Array.from(document.querySelectorAll('[id]')).map((el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('CalendarEditor — exit affordance', () => {
  it('offers a Cancel button beside Save that calls onCancel, not onSubmit', async () => {
    const { onCancel } = renderEditor()
    const cancelButton = screen.getByRole('button', { name: 'Cancel' })
    expect(cancelButton).toHaveAttribute('type', 'button') // never triggers form submit
    await userEvent.click(cancelButton)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('is not disabled while a save is pending, so the user can still back out', () => {
    renderEditor({ pending: true })
    expect(screen.getByRole('button', { name: 'Cancel' })).not.toBeDisabled()
  })
})
