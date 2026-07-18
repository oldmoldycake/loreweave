import { StrictMode } from 'react'
import { describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useSimulation } from './useSimulation'
import type { RenderModel, RenderNode } from './graphData'

const RNODE = (id: string, degree = 1): RenderNode => ({
  id, name: `n-${id}`, slug: `n-${id}`, entityTypeId: 't1', color: '#3e5ba9',
  degree, summary: '', portraitMediaId: null, portraitThumbReady: false,
  hasMore: false, isRoot: false,
})
const MODEL = (ids: string[], edges: [string, string][] = []): RenderModel => ({
  nodes: ids.map((i) => RNODE(i)),
  edges: edges.map(([s, t], i) => ({
    id: `e${i}`, source: s, target: t, label: 'ally of', directional: false, color: '#3e5ba9',
  })),
})

describe('useSimulation', () => {
  it('assigns numeric positions to every node and edge endpoint', () => {
    const { result } = renderHook(() => useSimulation(MODEL(['a', 'b'], [['a', 'b']]), null))
    for (const n of result.current.nodes) {
      expect(Number.isFinite(n.x)).toBe(true)
      expect(Number.isFinite(n.y)).toBe(true)
    }
    expect(result.current.edges).toHaveLength(1)
    expect(Number.isFinite(result.current.edges[0].sx)).toBe(true)
  })

  it('keeps existing node objects across model updates (warm restart)', () => {
    const { result, rerender } = renderHook(
      ({ model }) => useSimulation(model, null),
      { initialProps: { model: MODEL(['a']) } },
    )
    const before = result.current.nodes.find((n) => n.id === 'a')!
    rerender({ model: MODEL(['a', 'b']) })
    const after = result.current.nodes.find((n) => n.id === 'a')!
    expect(after).toBe(before) // same object — position carried, not re-seeded
  })

  it('spawns expansion nodes near the origin node', () => {
    const { result, rerender } = renderHook(
      ({ model, at }: { model: RenderModel; at: string | null }) => useSimulation(model, at),
      { initialProps: { model: MODEL(['a']), at: null as string | null } },
    )
    const origin = result.current.nodes[0]
    rerender({ model: MODEL(['a', 'b', 'c']), at: 'a' })
    for (const id of ['b', 'c']) {
      const n = result.current.nodes.find((x) => x.id === id)!
      const dist = Math.hypot(n.x - origin.x, n.y - origin.y)
      expect(dist).toBeLessThan(200)
    }
  })

  it('stays idempotent under StrictMode double-invoke', () => {
    const model = MODEL(['a', 'b', 'c'])
    const { result, rerender } = renderHook(
      ({ model }: { model: RenderModel }) => useSimulation(model, null),
      { initialProps: { model }, wrapper: StrictMode },
    )
    // First render (double-invoked by StrictMode) still yields finite, pre-spread
    // positions with no duplicate/dropped nodes from a re-advanced ring/phyllotaxis index.
    expect(result.current.nodes).toHaveLength(3)
    for (const n of result.current.nodes) {
      expect(Number.isFinite(n.x)).toBe(true)
      expect(Number.isFinite(n.y)).toBe(true)
    }

    const before = result.current.nodes.find((n) => n.id === 'a')!
    rerender({ model: MODEL(['a', 'b', 'c', 'd']) })
    const after = result.current.nodes.find((n) => n.id === 'a')!
    expect(after).toBe(before) // object identity preserved across the StrictMode-wrapped update too
  })

  it('drag pins during and releases after', () => {
    const { result } = renderHook(() => useSimulation(MODEL(['a']), null))
    act(() => result.current.drag.start('a'))
    act(() => result.current.drag.move('a', 42, 17))
    expect(result.current.nodes[0].fx).toBe(42)
    act(() => result.current.drag.end('a'))
    expect(result.current.nodes[0].fx).toBeNull()
  })
})
