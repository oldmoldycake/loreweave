import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  ENTER_BUFFER_MS,
  ENTER_NODE_MS,
  ENTER_STAGGER_MAX_MS,
  GraphCanvas,
  isEntering,
} from './GraphCanvas'
import type { GraphCanvasHandle } from './GraphCanvas'
import type { SimNode, PositionedEdge } from './useSimulation'
import * as labelLayout from './labelLayout'
import { useSimulation } from './useSimulation'
import type { RenderModel, RenderNode } from './graphData'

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

  it('hover dims the whole edge — arrowhead and label too, not just the path', () => {
    const { container } = render(
      <GraphCanvas worldId="w1" drag={drag} selectedId={null}
        onSelect={vi.fn()} onExpand={vi.fn()}
        nodes={[SNODE('a'), SNODE('b', { x: 50 }), SNODE('c', { x: 120 })]}
        edges={[
          { ...SEDGE('e1', 'a', 'b'), directional: true },
          { ...SEDGE('e2', 'b', 'c'), directional: true },
        ]} />,
    )
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'n-a' }))
    // e1 (a-b) is incident to the hovered node; e2 (b-c) is not, so only e2 dims.
    expect(container.querySelectorAll('polygon')).toHaveLength(2)
    expect(container.querySelectorAll('polygon.graph-dim')).toHaveLength(1)
    expect(container.querySelectorAll('text.graph-dim')).toHaveLength(1)
  })

  it('enter class survives a same-id tick re-render, then expires after the window', () => {
    const t0 = 10_000
    const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(t0)
    const nodes = [SNODE('a', { hasMore: true }), SNODE('b', { x: 50 })]
    const edges = [SEDGE('e1', 'a', 'b')]
    const { rerender } = render(
      <GraphCanvas worldId="w1" nodes={nodes} edges={edges} drag={drag} selectedId={null}
        onSelect={vi.fn()} onExpand={vi.fn()} />,
    )
    expect(screen.getByRole('button', { name: 'n-a' }).classList.contains('graph-node-enter')).toBe(true)

    // ~16ms tick re-render (same ids, new array wrapper): must NOT strip the class early.
    nowSpy.mockReturnValue(t0 + 16)
    rerender(
      <GraphCanvas worldId="w1" nodes={[...nodes]} edges={[...edges]} drag={drag} selectedId={null}
        onSelect={vi.fn()} onExpand={vi.fn()} />,
    )
    expect(screen.getByRole('button', { name: 'n-a' }).classList.contains('graph-node-enter')).toBe(true)

    // Past the full window (max stagger + duration + buffer): class should be gone.
    nowSpy.mockReturnValue(t0 + ENTER_STAGGER_MAX_MS + ENTER_NODE_MS + ENTER_BUFFER_MS + 1)
    rerender(
      <GraphCanvas worldId="w1" nodes={[...nodes]} edges={[...edges]} drag={drag} selectedId={null}
        onSelect={vi.fn()} onExpand={vi.fn()} />,
    )
    expect(screen.getByRole('button', { name: 'n-a' }).classList.contains('graph-node-enter')).toBe(false)

    nowSpy.mockRestore()
  })

  it('re-enters nodes that leave and come back (e.g. a filter toggled off then on), instead of replaying their stale timestamp', () => {
    const t0 = 10_000
    const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(t0)
    const nodes = [SNODE('a', { hasMore: true }), SNODE('b', { x: 50 })]
    const edges = [SEDGE('e1', 'a', 'b')]
    const { rerender } = render(
      <GraphCanvas worldId="w1" nodes={nodes} edges={edges} drag={drag} selectedId={null}
        onSelect={vi.fn()} onExpand={vi.fn()} />,
    )
    expect(screen.getByRole('button', { name: 'n-a' }).classList.contains('graph-node-enter')).toBe(true)

    // Well past the enter window: 'a's animation has long finished.
    nowSpy.mockReturnValue(t0 + ENTER_STAGGER_MAX_MS + ENTER_NODE_MS + ENTER_BUFFER_MS + 1)

    // Filter toggled off: 'a' (and its edge) drop out of the model entirely.
    rerender(
      <GraphCanvas worldId="w1" nodes={[SNODE('b', { x: 50 })]} edges={[]} drag={drag} selectedId={null}
        onSelect={vi.fn()} onExpand={vi.fn()} />,
    )
    expect(screen.queryByRole('button', { name: 'n-a' })).not.toBeInTheDocument()

    // Filter toggled back on later: 'a' reappears. It should be treated as a
    // brand-new entry (fresh timestamp), not replay its stale original `at`.
    nowSpy.mockReturnValue(t0 + ENTER_STAGGER_MAX_MS + ENTER_NODE_MS + ENTER_BUFFER_MS + 5000)
    rerender(
      <GraphCanvas worldId="w1" nodes={nodes} edges={edges} drag={drag} selectedId={null}
        onSelect={vi.fn()} onExpand={vi.fn()} />,
    )
    expect(screen.getByRole('button', { name: 'n-a' }).classList.contains('graph-node-enter')).toBe(true)

    nowSpy.mockRestore()
  })

  it('zoom handle changes the canvas transform', () => {
    const ref = createRef<GraphCanvasHandle>()
    const { container } = draw({ ref } as never)
    const g = container.querySelector('svg > g')!
    const before = g.getAttribute('transform')
    act(() => ref.current!.zoomIn())
    expect(g.getAttribute('transform')).not.toBe(before)
  })

  it('far zoom switches to dot mode with sparse labels', () => {
    const ref = createRef<GraphCanvasHandle>()
    const { container } = render(
      <GraphCanvas ref={ref} worldId="w1" drag={drag} selectedId={null}
        onSelect={vi.fn()} onExpand={vi.fn()}
        nodes={[SNODE('a', { degree: 9 }), SNODE('b', { x: 50 }), SNODE('c', { x: 120 })]}
        edges={[]} />,
    )
    act(() => ref.current!.zoomOut()); act(() => ref.current!.zoomOut()) // k ≈ 0.51 ≤ ZOOM_FAR
    expect(container.querySelector('svg')!.dataset.zoomMode).toBe('far')
  })

  it('glideTo centers the target node', () => {
    const ref = createRef<GraphCanvasHandle>()
    const { container } = draw({ ref } as never)
    act(() => ref.current!.glideTo('b'))
    const transform = container.querySelector('svg > g')!.getAttribute('transform')!
    expect(transform).not.toContain('scale(1)') // zoomed to ≥1.2
  })

  it('only the primary button drags a node, and so does a finger', () => {
    draw()
    const node = screen.getByRole('button', { name: 'n-a' })
    // With Ctrl, a click opens the menu on a Mac.
    for (const press of [{ button: 1 }, { button: 2 }, { ctrlKey: true }]) {
      fireEvent.pointerDown(node, { ...press, clientX: 100, clientY: 100 })
      fireEvent.pointerMove(node, { ...press, clientX: 150, clientY: 100 })
      fireEvent.pointerUp(node, { ...press, clientX: 150, clientY: 100 })
    }
    expect(drag.start).not.toHaveBeenCalled()
    expect(drag.move).not.toHaveBeenCalled()

    fireEvent.pointerDown(node, { pointerType: 'touch', clientX: 100, clientY: 100 })
    fireEvent.pointerMove(node, { pointerType: 'touch', clientX: 150, clientY: 100 })
    expect(drag.start).toHaveBeenCalledTimes(1)
    expect(drag.move).toHaveBeenCalledTimes(1)
  })

  it('a click selects a node right after a finger has moved another, also with Ctrl', () => {
    const onSelect = vi.fn()
    draw({ onSelect })
    const [a, b] = ['n-a', 'n-b'].map((name) => screen.getByRole('button', { name }))
    fireEvent.pointerDown(a, { pointerType: 'touch', clientX: 100, clientY: 100 })
    fireEvent.pointerMove(a, { pointerType: 'touch', clientX: 150, clientY: 100 })
    fireEvent.pointerUp(a, { pointerType: 'touch', clientX: 150, clientY: 100 }) // no click follows
    fireEvent.pointerDown(b, { ctrlKey: true })
    fireEvent.pointerUp(b, { ctrlKey: true })
    fireEvent.click(b, { ctrlKey: true })
    expect(onSelect).toHaveBeenCalledWith('b')
  })

  it('zooms with the wheel over a node, and moves unless the press opens the menu', () => {
    const { container } = draw()
    const svg = container.querySelector('svg')!
    const view = () => svg.querySelector('g')!.getAttribute('transform')
    // d3 reads the window off the event, and jsdom takes none of ours for it.
    const mouse = (target: Element | Document, type: string, init: MouseEventInit) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
      Object.defineProperty(event, 'view', { value: window })
      fireEvent(target, event)
    }
    const pan = (button: number, keys: MouseEventInit = {}) => {
      mouse(svg, 'mousedown', { clientX: 100, clientY: 100, button, ...keys })
      mouse(document, 'mousemove', { clientX: 150, clientY: 100 })
      mouse(document, 'mouseup', { clientX: 150, clientY: 100, button })
      return view()
    }
    expect(pan(2)).toBe('translate(400 300) scale(1)')
    expect(pan(0, { ctrlKey: true })).toBe('translate(400 300) scale(1)')
    expect(pan(0)).toBe('translate(450 300) scale(1)')
    expect(pan(1)).toBe('translate(500 300) scale(1)')

    fireEvent.wheel(screen.getByRole('button', { name: 'n-a' }), { deltaY: -500 })
    expect(view()).toContain('scale(2)')
    // A pinch on a trackpad.
    fireEvent.wheel(screen.getByRole('button', { name: 'n-a' }), { deltaY: 50, ctrlKey: true })
    expect(view()).toContain('scale(1)')
  })
})

// Live-wired harness (real useSimulation → GraphCanvas) for the cost property:
// a bare simulation tick must NOT rerun the O(n²) label-collision pass. Driving
// ticks the way production does (setTick via drag.move) is the only faithful way
// to catch the per-tick recompute — GraphCanvas's own memos are correct given
// their inputs; the waste is that a fresh per-tick array used to invalidate them.
const RNODE = (id: string, degree = 1): RenderNode => ({
  id, name: `n-${id}`, slug: `n-${id}`, entityTypeId: 't1', color: '#3e5ba9',
  degree, summary: '', portraitMediaId: null, portraitThumbReady: false,
  hasMore: false, isRoot: false,
})
const MODEL = (n: number): RenderModel => ({
  nodes: Array.from({ length: n }, (_, i) => RNODE(String(i), (i % 5) + 1)),
  edges: [],
})

let harnessSim: ReturnType<typeof useSimulation> | null = null
function SimHarness({ model }: { model: RenderModel }) {
  const sim = useSimulation(model, null)
  harnessSim = sim
  return (
    <GraphCanvas
      worldId="w1"
      nodes={sim.nodes}
      edges={sim.edges}
      drag={sim.drag}
      selectedId={null}
      onSelect={() => {}}
      onExpand={() => {}}
    />
  )
}

describe('GraphCanvas label-layout cost', () => {
  it('does not recompute label layout on every simulation tick', () => {
    const spy = vi.spyOn(labelLayout, 'computeVisibleLabels')
    // Freeze the label-throttle clock so the assertion is about identity/deps,
    // not wall-clock timing.
    const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(5_000)

    const model = MODEL(60)
    const { rerender } = render(<SimHarness model={model} />)
    // The initial render (a model change) computes the layout at least once.
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(1)

    spy.mockClear()
    // 20 bare simulation ticks: same model, positions nudged, no zoom/hover change.
    for (let i = 0; i < 20; i++) {
      act(() => {
        harnessSim!.drag.move('0', i + 1, i + 1)
      })
    }
    expect(spy.mock.calls.length).toBeLessThan(5)

    // A genuine model change still refreshes the layout — the throttle is not a freeze.
    spy.mockClear()
    rerender(<SimHarness model={MODEL(61)} />)
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(1)

    nowSpy.mockRestore()
    spy.mockRestore()
  })
})

describe('isEntering', () => {
  it('is true right at the entry point (no delay, no time elapsed)', () => {
    expect(isEntering({ at: 1000, delay: 0 }, ENTER_NODE_MS, 1000)).toBe(true)
  })

  it('is true just inside the window, including a stagger delay', () => {
    const entry = { at: 1000, delay: 180 }
    const now = entry.at + entry.delay + ENTER_NODE_MS + ENTER_BUFFER_MS - 1
    expect(isEntering(entry, ENTER_NODE_MS, now)).toBe(true)
  })

  it('is false exactly at delay + duration + buffer', () => {
    const entry = { at: 1000, delay: 180 }
    const now = entry.at + entry.delay + ENTER_NODE_MS + ENTER_BUFFER_MS
    expect(isEntering(entry, ENTER_NODE_MS, now)).toBe(false)
  })

  it('is false well past the window, even at the max stagger delay', () => {
    const entry = { at: 1000, delay: ENTER_STAGGER_MAX_MS }
    const now = entry.at + ENTER_STAGGER_MAX_MS + ENTER_NODE_MS + ENTER_BUFFER_MS + 1000
    expect(isEntering(entry, ENTER_NODE_MS, now)).toBe(false)
  })
})
