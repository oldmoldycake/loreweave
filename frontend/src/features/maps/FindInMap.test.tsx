import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { FindInMap } from './FindInMap'
import type { CanvasPin } from './mapData'

const pin = (id: string, name: string): CanvasPin => ({
  id,
  x: 0,
  y: 0,
  name,
  color: '#888',
  kind: 'entity',
  hidden: false,
  entity: null,
  targetMapId: null,
})

describe('FindInMap', () => {
  it('does not filter below 2 characters', async () => {
    render(<FindInMap features={[pin('a', 'Mira'), pin('b', 'Kael')]} onJump={vi.fn()} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Find a feature' }), 'm')
    expect(screen.queryByRole('button', { name: 'Mira' })).not.toBeInTheDocument()
  })

  it('filters pins by substring at 2+ characters', async () => {
    render(<FindInMap features={[pin('a', 'Mira'), pin('b', 'Kael')]} onJump={vi.fn()} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Find a feature' }), 'mi')
    expect(screen.getByRole('button', { name: 'Mira' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Kael' })).not.toBeInTheDocument()
  })

  it('Enter jumps to the first match and clears the query', async () => {
    const onJump = vi.fn()
    render(<FindInMap features={[pin('a', 'Mira')]} onJump={onJump} />)
    const input = screen.getByRole('textbox', { name: 'Find a feature' })
    await userEvent.type(input, 'mi{Enter}')
    expect(onJump).toHaveBeenCalledWith('a')
    expect(input).toHaveValue('')
  })

  it('clicking a match jumps, clears the query, and keeps the search focused', async () => {
    const onJump = vi.fn()
    render(<FindInMap features={[pin('a', 'Mira')]} onJump={onJump} />)
    const input = screen.getByRole('textbox', { name: 'Find a feature' })
    await userEvent.type(input, 'mi')
    await userEvent.click(screen.getByRole('button', { name: 'Mira' }))
    expect(onJump).toHaveBeenCalledWith('a')
    expect(input).toHaveValue('')
    expect(input).toHaveFocus()
  })

  it('shows an empty-state line when nothing matches at 2+ characters', async () => {
    render(<FindInMap features={[pin('a', 'Mira')]} onJump={vi.fn()} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Find a feature' }), 'zzz')
    expect(screen.getByText('No features by that name.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mira' })).not.toBeInTheDocument()
  })

  it('renders a per-row type-color dot for each match', async () => {
    render(<FindInMap features={[pin('a', 'Mira')]} onJump={vi.fn()} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Find a feature' }), 'mi')
    const row = screen.getByRole('button', { name: 'Mira' })
    const dot = row.querySelector('[aria-hidden]') as HTMLElement
    expect(dot).not.toBeNull()
    expect(dot.style.backgroundColor).not.toBe('')
  })

  it('caps matches at 8', async () => {
    const many = Array.from({ length: 10 }, (_, i) => pin(`p${i}`, `Mira ${i}`))
    render(<FindInMap features={many} onJump={vi.fn()} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Find a feature' }), 'mira')
    expect(screen.getAllByRole('button')).toHaveLength(8)
  })

  it('Escape clears the query', async () => {
    render(<FindInMap features={[pin('a', 'Mira')]} onJump={vi.fn()} />)
    const input = screen.getByRole('textbox', { name: 'Find a feature' })
    await userEvent.type(input, 'mira')
    expect(input).toHaveValue('mira')
    await userEvent.keyboard('{Escape}')
    expect(input).toHaveValue('')
  })

  it("'/' focuses the input globally", async () => {
    render(<FindInMap features={[]} onJump={vi.fn()} />)
    await userEvent.keyboard('/')
    expect(screen.getByRole('textbox', { name: 'Find a feature' })).toHaveFocus()
  })

  it("'/' typed into another input does not steal focus", async () => {
    render(
      <>
        <input aria-label="decoy" />
        <FindInMap features={[]} onJump={vi.fn()} />
      </>,
    )
    const decoy = screen.getByRole('textbox', { name: 'decoy' })
    decoy.focus()
    await userEvent.type(decoy, '/')
    expect(screen.getByRole('textbox', { name: 'Find a feature' })).not.toHaveFocus()
    expect(decoy).toHaveFocus()
    expect(decoy).toHaveValue('/')
  })
})
