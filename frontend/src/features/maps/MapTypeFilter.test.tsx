import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MapTypeFilter } from './MapTypeFilter'

const TYPES = [
  { id: 't1', name: 'Person' },
  { id: 't2', name: 'Location' },
]

describe('MapTypeFilter', () => {
  it('renders a chip per type', () => {
    render(<MapTypeFilter types={TYPES} active={new Set()} onToggle={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Person' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Location' })).toBeInTheDocument()
  })

  it('fires onToggle with the type id when clicked', async () => {
    const onToggle = vi.fn()
    render(<MapTypeFilter types={TYPES} active={new Set()} onToggle={onToggle} />)
    await userEvent.click(screen.getByRole('button', { name: 'Person' }))
    expect(onToggle).toHaveBeenCalledWith('t1')
  })

  it('empty active set shows all chips as selected', () => {
    render(<MapTypeFilter types={TYPES} active={new Set()} onToggle={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Person' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Location' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('non-empty active set only marks its members as selected', () => {
    render(<MapTypeFilter types={TYPES} active={new Set(['t1'])} onToggle={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Person' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Location' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('renders nothing when there are no types', () => {
    const { container } = render(<MapTypeFilter types={[]} active={new Set()} onToggle={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })
})
