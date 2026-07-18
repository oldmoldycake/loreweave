import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FindInGraph } from './FindInGraph'
import type { RenderNode } from './graphData'

const RNODE = (id: string, name: string): RenderNode => ({
  id,
  name,
  slug: id,
  entityTypeId: 't1',
  color: '#3e5ba9',
  degree: 0,
  summary: '',
  portraitMediaId: null,
  portraitThumbReady: false,
  hasMore: false,
  isRoot: false,
})

describe('FindInGraph', () => {
  it('filters loaded nodes and picks on click', async () => {
    const onPick = vi.fn()
    render(<FindInGraph nodes={[RNODE('a', 'Mira'), RNODE('b', 'Kael')]} onPick={onPick} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Find in graph' }), 'mi')
    await userEvent.click(screen.getByRole('button', { name: /Mira/ }))
    expect(onPick).toHaveBeenCalledWith('a')
  })

  it('Enter picks the first match; no-match shows the guidance copy', async () => {
    const onPick = vi.fn()
    render(<FindInGraph nodes={[RNODE('a', 'Mira')]} onPick={onPick} />)
    const input = screen.getByRole('textbox', { name: 'Find in graph' })
    await userEvent.type(input, 'mi{Enter}')
    expect(onPick).toHaveBeenCalledWith('a')
    await userEvent.type(input, 'zzz')
    expect(screen.getByText('Not in view — try expanding, or browse Entities.')).toBeInTheDocument()
  })

  it("'/' focuses the input globally", async () => {
    render(<FindInGraph nodes={[]} onPick={vi.fn()} />)
    await userEvent.keyboard('/')
    expect(screen.getByRole('textbox', { name: 'Find in graph' })).toHaveFocus()
  })
})
