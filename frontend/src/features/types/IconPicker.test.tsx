import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IconPicker } from './IconPicker'

describe('IconPicker', () => {
  it('shows the current icon and name on the trigger', () => {
    render(<IconPicker value="crown" onChange={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: /icon: crown/i })
    expect(trigger).toHaveTextContent('crown')
    expect(trigger.querySelector('svg')).not.toBeNull()
  })

  it('draws the default icon of a new type without fetching the icon library', () => {
    render(<IconPicker value="box" onChange={vi.fn()} />)
    // Checked before any await, so only an icon from the catalog can be there.
    expect(screen.getByRole('button', { name: /icon: box/i }).querySelector('svg')).not.toBeNull()
  })

  it('renders the trigger as type="button" so it cannot submit a surrounding form', () => {
    render(<IconPicker value="crown" onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: /icon: crown/i })).toHaveAttribute(
      'type',
      'button',
    )
  })

  it('opens a popover with a search input and the full catalog grid, focusing search', async () => {
    render(<IconPicker value="user" onChange={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: /icon: user/i }))
    const search = await screen.findByRole('textbox', { name: /search icons/i })
    expect(search).toBeInTheDocument()
    expect(document.activeElement).toBe(search)
    expect(screen.getByRole('button', { name: /^use icon sword$/i })).toBeInTheDocument()
  })

  it('typing a query filters the grid to matching icons', async () => {
    render(<IconPicker value="user" onChange={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: /icon: user/i }))
    const search = await screen.findByRole('textbox', { name: /search icons/i })
    await userEvent.type(search, 'map')
    expect(screen.getByRole('button', { name: /^use icon map-pin$/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^use icon map$/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^use icon sword$/i })).toBeNull()
  })

  it('clicking an icon reports its name and closes the popover', async () => {
    const onChange = vi.fn()
    render(<IconPicker value="user" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /icon: user/i }))
    const search = await screen.findByRole('textbox', { name: /search icons/i })
    await userEvent.type(search, 'map')
    await userEvent.click(screen.getByRole('button', { name: /^use icon map-pin$/i }))
    expect(onChange).toHaveBeenCalledWith('map-pin')
    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: /search icons/i })).toBeNull(),
    )
  })

  it('closes on Escape', async () => {
    render(<IconPicker value="user" onChange={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: /icon: user/i }))
    await screen.findByRole('textbox', { name: /search icons/i })
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: /search icons/i })).toBeNull(),
    )
  })

  it('closes on outside click', async () => {
    render(
      <div>
        <IconPicker value="user" onChange={vi.fn()} />
        <button>outside</button>
      </div>,
    )
    await userEvent.click(screen.getByRole('button', { name: /icon: user/i }))
    await screen.findByRole('textbox', { name: /search icons/i })
    await userEvent.click(screen.getByRole('button', { name: 'outside' }))
    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: /search icons/i })).toBeNull(),
    )
  })

  it('shows a message when no icon matches the query', async () => {
    render(<IconPicker value="user" onChange={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: /icon: user/i }))
    const search = await screen.findByRole('textbox', { name: /search icons/i })
    await userEvent.type(search, 'zzzznotanicon')
    expect(await screen.findByText(/no icons found/i)).toBeInTheDocument()
  })

  it('still shows the name for a legacy value outside the curated catalog', () => {
    render(<IconPicker value="zzz-not-a-real-icon" onChange={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: /icon: zzz-not-a-real-icon/i })
    expect(trigger).toHaveTextContent('zzz-not-a-real-icon')
  })

  it('resolves an actual icon for a legacy value that is a real Tabler name outside the catalog', async () => {
    render(<IconPicker value="paint" onChange={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: /icon: paint/i })
    await waitFor(() => expect(trigger.querySelector('svg')).not.toBeNull())
  })
})
