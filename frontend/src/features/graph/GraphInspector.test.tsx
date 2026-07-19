import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { GraphInspector } from './GraphInspector'
import type { RenderNode } from './graphData'

const NODE: RenderNode = {
  id: 'a', name: 'Mira', slug: 'mira', entityTypeId: 't1', color: '#3e5ba9',
  degree: 12, summary: 'Herbalist of the Low Quarter', portraitMediaId: null,
  portraitThumbReady: false, hasMore: true, isRoot: false,
}
const draw = (over: Partial<RenderNode> = {}, props: Record<string, unknown> = {}) =>
  render(
    <MemoryRouter>
      <GraphInspector node={{ ...NODE, ...over }} worldId="w1" typeName={() => 'Character'}
        onClose={vi.fn()} onExpand={vi.fn()} onFocusHere={vi.fn()} {...props} />
    </MemoryRouter>,
  )

describe('GraphInspector', () => {
  it('shows identity, ties, summary, and a working entity link', () => {
    draw()
    expect(screen.getByRole('heading', { name: 'Mira' })).toBeInTheDocument()
    expect(screen.getByText('Character')).toBeInTheDocument()
    expect(screen.getByText('12 ties')).toBeInTheDocument()
    expect(screen.getByText('Herbalist of the Low Quarter')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open entity' })).toHaveAttribute(
      'href', '/worlds/w1/entities/a',
    )
  })

  it('fully-shown node explains itself instead of a dead button', () => {
    draw({ hasMore: false })
    expect(screen.queryByRole('button', { name: 'Expand ties' })).not.toBeInTheDocument()
    expect(screen.getByText('All ties in view')).toBeInTheDocument()
  })

  it('expandable node shows an enabled Expand ties button', async () => {
    const onExpand = vi.fn()
    draw({ hasMore: true }, { onExpand })
    const btn = screen.getByRole('button', { name: 'Expand ties' })
    expect(btn).toBeEnabled()
    await userEvent.click(btn)
    expect(onExpand).toHaveBeenCalledWith('a')
  })

  it('focus-here fires', async () => {
    const onFocusHere = vi.fn()
    draw({ hasMore: false }, { onFocusHere })
    await userEvent.click(screen.getByRole('button', { name: 'Focus here' }))
    expect(onFocusHere).toHaveBeenCalledWith('a')
  })

  it('shows singular tie label when degree is 1', () => {
    draw({ degree: 1 })
    expect(screen.getByText('1 tie')).toBeInTheDocument()
  })

  it('regression: with no worldId and no href/media overrides, renders no broken link or image', () => {
    // Simulates a misconfigured public composition (no :worldId route param,
    // an override dropped) — must degrade to a safe no-link/no-image render
    // rather than interpolate "undefined" into an href/src.
    draw({ portraitMediaId: 'm1', portraitThumbReady: true }, { worldId: undefined })
    expect(screen.queryByRole('link', { name: 'Open entity' })).not.toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(document.body.innerHTML).not.toContain('undefined')
  })
})
