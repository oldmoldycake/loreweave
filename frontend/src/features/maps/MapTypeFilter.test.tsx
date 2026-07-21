import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MapTypeFilter } from './MapTypeFilter'

const TYPES = [
  { id: 't1', name: 'Person' },
  { id: 't2', name: 'Location' },
]

describe('MapTypeFilter', () => {
  it('collapses the types behind a Filters button, opening a checkbox popover', async () => {
    render(<MapTypeFilter types={TYPES} active={new Set()} onToggle={vi.fn()} />)
    // No naked chip row over the art: the types live behind the Filters button.
    expect(screen.queryByRole('checkbox', { name: 'Person' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    expect(screen.getByRole('checkbox', { name: 'Person' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Location' })).toBeInTheDocument()
  })

  it('fires onToggle with the type id when its checkbox is clicked', async () => {
    const onToggle = vi.fn()
    render(<MapTypeFilter types={TYPES} active={new Set()} onToggle={onToggle} />)
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Person' }))
    expect(onToggle).toHaveBeenCalledWith('t1')
  })

  it('empty active set shows all types checked and no active-count badge', async () => {
    render(<MapTypeFilter types={TYPES} active={new Set()} onToggle={vi.fn()} />)
    // No count in the accessible name when nothing is filtered.
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    expect(screen.getByRole('checkbox', { name: 'Person' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Location' })).toBeChecked()
  })

  it('a non-empty active set checks only its members and badges the count', async () => {
    render(<MapTypeFilter types={TYPES} active={new Set(['t1'])} onToggle={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Filters (1 active)' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Filters/ }))
    expect(screen.getByRole('checkbox', { name: 'Person' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Location' })).not.toBeChecked()
  })

  it('closes the popover on an outside pointerdown', async () => {
    render(<MapTypeFilter types={TYPES} active={new Set()} onToggle={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    expect(screen.getByRole('checkbox', { name: 'Person' })).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('checkbox', { name: 'Person' })).not.toBeInTheDocument()
  })

  it('renders nothing when there are no types', () => {
    const { container } = render(<MapTypeFilter types={[]} active={new Set()} onToggle={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })
})
