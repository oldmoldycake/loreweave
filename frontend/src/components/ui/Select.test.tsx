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
})
