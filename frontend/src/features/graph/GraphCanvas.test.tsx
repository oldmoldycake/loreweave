import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GraphCanvas } from './GraphCanvas'
import type { SimNode, PositionedEdge } from './useSimulation'

const SNODE = (id: string, over: Partial<SimNode> = {}): SimNode => ({
  id, name: `n-${id}`, slug: `n-${id}`, entityTypeId: 't1', color: '#3e5ba9',
  degree: 1, summary: '', portraitMediaId: null, portraitThumbReady: false,
  hasMore: false, isRoot: false, x: 0, y: 0, ...over,
})
const SEDGE = (id: string, s: string, t: string): PositionedEdge => ({
  id, source: s, target: t, label: 'ally of', directional: false, color: '#3e5ba9',
  sx: 0, sy: 0, tx: 50, ty: 0,
})
const drag = { start: vi.fn(), move: vi.fn(), end: vi.fn() }

afterEach(() => vi.clearAllMocks())

function draw(over: Partial<Parameters<typeof GraphCanvas>[0]> = {}) {
  return render(
    <GraphCanvas
      worldId="w1"
      nodes={[SNODE('a', { hasMore: true }), SNODE('b', { x: 50 })]}
      edges={[SEDGE('e1', 'a', 'b')]}
      drag={drag}
      selectedId={null}
      onSelect={vi.fn()}
      onExpand={vi.fn()}
      {...over}
    />,
  )
}

describe('GraphCanvas', () => {
  it('renders nodes as accessible buttons', () => {
    draw()
    expect(screen.getByRole('button', { name: 'n-a' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'n-b' })).toBeInTheDocument()
  })

  it('click selects; double-click expands only has_more nodes', async () => {
    const onSelect = vi.fn()
    const onExpand = vi.fn()
    draw({ onSelect, onExpand })
    await userEvent.click(screen.getByRole('button', { name: 'n-a' }))
    expect(onSelect).toHaveBeenCalledWith('a')
    await userEvent.dblClick(screen.getByRole('button', { name: 'n-a' }))
    expect(onExpand).toHaveBeenCalledWith('a')
    await userEvent.dblClick(screen.getByRole('button', { name: 'n-b' }))
    expect(onExpand).not.toHaveBeenCalledWith('b')
  })

  it('Enter selects via keyboard', () => {
    const onSelect = vi.fn()
    draw({ onSelect })
    fireEvent.keyDown(screen.getByRole('button', { name: 'n-b' }), { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith('b')
  })

  it('hover dims non-neighbors', () => {
    const { container } = render(
      <GraphCanvas worldId="w1" drag={drag} selectedId={null}
        onSelect={vi.fn()} onExpand={vi.fn()}
        nodes={[SNODE('a'), SNODE('b', { x: 50 }), SNODE('c', { x: 120 })]}
        edges={[SEDGE('e1', 'a', 'b')]} />,
    )
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'n-a' }))
    expect(screen.getByRole('button', { name: 'n-c' }).classList.contains('graph-dim')).toBe(true)
    expect(screen.getByRole('button', { name: 'n-b' }).classList.contains('graph-dim')).toBe(false)
    expect(container.querySelectorAll('.graph-pulse')).toHaveLength(0)
  })

  it('selection renders the pulse ring', () => {
    const { container } = draw({ selectedId: 'a' })
    expect(container.querySelectorAll('.graph-pulse')).toHaveLength(1)
  })
})
