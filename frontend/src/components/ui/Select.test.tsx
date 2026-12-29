import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Select } from './Select'

const ITEMS = [
  { value: 'viewer', label: 'Viewer' },
  { value: 'editor', label: 'Editor' },
  { value: 'owner', label: 'Owner' },
]

describe('Select', () => {
  it('shows the selected label and opens to the option list', async () => {
    render(<Select items={ITEMS} value="editor" onValueChange={() => {}} />)
    const trigger = screen.getByRole('combobox')
    expect(trigger).toHaveTextContent('Editor')
    await userEvent.click(trigger)
    expect(await screen.findByRole('option', { name: 'Owner' })).toBeInTheDocument()
  })

  it('selecting an option reports the value', async () => {
    const onValueChange = vi.fn()
    render(<Select items={ITEMS} value="viewer" onValueChange={onValueChange} />)
    await userEvent.click(screen.getByRole('combobox'))
    await userEvent.click(await screen.findByRole('option', { name: 'Owner' }))
    expect(onValueChange).toHaveBeenCalledWith('owner')
  })

  it('renders a placeholder when value is null', () => {
    render(
      <Select items={ITEMS} value={null} onValueChange={() => {}} placeholder="Pick a role" />,
    )
    expect(screen.getByRole('combobox')).toHaveTextContent('Pick a role')
  })

  it('shows what an empty choice is called, not the placeholder', () => {
    const items = [{ value: '', label: 'Ungrouped' }, ...ITEMS]
    const { rerender } = render(<Select items={items} value="" onValueChange={() => {}} />)
    expect(screen.getByRole('combobox')).toHaveTextContent('Ungrouped')
    // Without such a choice, '' is nothing chosen yet.
    rerender(<Select items={ITEMS} value="" onValueChange={() => {}} />)
    expect(screen.getByRole('combobox')).toHaveTextContent('Select…')
  })

  it('defaults to the full-width md size', () => {
    render(<Select items={ITEMS} value="editor" onValueChange={() => {}} />)
    expect(screen.getByRole('combobox')).toHaveClass('w-full', 'px-3', 'py-2', 'text-sm')
  })

  it('size="sm" applies compact trigger padding without forcing full width', () => {
    render(<Select items={ITEMS} value="editor" onValueChange={() => {}} size="sm" />)
    const trigger = screen.getByRole('combobox')
    expect(trigger).toHaveClass('px-2', 'py-1', 'text-sm')
    expect(trigger).not.toHaveClass('w-full')
  })

  it('keeps focus and error styling at the sm size', () => {
    render(
      <Select items={ITEMS} value="editor" onValueChange={() => {}} size="sm" error />,
    )
    const trigger = screen.getByRole('combobox')
    expect(trigger).toHaveClass('focus-visible:outline-2', 'focus-visible:outline-primary')
    expect(trigger).toHaveClass('border-danger')
    expect(trigger).toHaveAttribute('aria-invalid', 'true')
  })

  it('forwards disabled at the sm size', () => {
    render(
      <Select items={ITEMS} value="editor" onValueChange={() => {}} size="sm" disabled />,
    )
    expect(screen.getByRole('combobox')).toBeDisabled()
  })
})
