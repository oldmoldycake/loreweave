import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MapCanvas, type MapCanvasHandle } from './MapCanvas'
import type { CanvasPin, CanvasShape } from './mapData'

const pin = (over: Partial<CanvasPin> = {}): CanvasPin => ({
  id: 'p1',
  x: 0.5,
  y: 0.5,
  name: 'Frodo',
  color: '#8b5cf6',
  kind: 'entity',
  hidden: false,
  entity: {
    id: 'e1', slug: 'frodo', name: 'Frodo', summary: '',
    portraitMediaId: null, portraitThumbReady: false,
  },
  targetMapId: null,
  ...over,
})

function renderCanvas(props: Partial<React.ComponentProps<typeof MapCanvas>> = {}) {
  const onSelect = vi.fn()
  const utils = render(
    <div style={{ width: 800, height: 600 }}>
      <MapCanvas
        width={1000}
        height={500}
        imageUrl="/api/worlds/w1/maps/m1/render"
        pins={[pin()]}
        shapes={[]}
        selectedId={null}
        onSelect={onSelect}
        {...props}
      />
    </div>,
  )
  return { onSelect, ...utils }
}

describe('MapCanvas', () => {
  it('renders the image at intrinsic dimensions and a focusable pin', () => {
    renderCanvas()
    const img = document.querySelector('img')!
    expect(img.getAttribute('width')).toBe('1000')
    expect(screen.getByRole('button', { name: 'Frodo' })).toBeInTheDocument()
  })

  it('click selects; background click clears', () => {
    const { onSelect } = renderCanvas()
    fireEvent.click(screen.getByRole('button', { name: 'Frodo' }))
    expect(onSelect).toHaveBeenCalledWith('p1')
    fireEvent.click(screen.getByTestId('map-canvas'))
    expect(onSelect).toHaveBeenLastCalledWith(null)
  })

  it('drops a vertex on a click that lands on a pin while a drawing tool is active', () => {
    // A pin marker is SCREEN-space and covers real map area when zoomed out;
    // with a drawing tool active it must be scenery, not a selectable target,
    // or a border can never be traced through the populated part of a map.
    const onDrawClick = vi.fn()
    const onSelect = vi.fn()
    renderCanvas({ tool: 'region', onDrawClick, onSelect })
    fireEvent.click(screen.getByRole('button', { name: 'Frodo' }))
    expect(onDrawClick).toHaveBeenCalledTimes(1)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('still selects a pin when no drawing tool is active', () => {
    const onSelect = vi.fn()
    renderCanvas({ onSelect })
    fireEvent.click(screen.getByRole('button', { name: 'Frodo' }))
    expect(onSelect).toHaveBeenCalledWith('p1')
  })

  it('a drag starting on a pin draws instead of moving the pin while a drawing tool is active', () => {
    // Same scenery rule as the click case above, for the drag gesture: a pin
    // must not be draggable out from under a stroke being traced through it.
    const onPinMoved = vi.fn()
    const onDrawRun = vi.fn()
    renderCanvas({ tool: 'region', draggable: true, onPinMoved, onDrawRun })
    const btn = screen.getByRole('button', { name: 'Frodo' })
    fireEvent.pointerDown(btn, { clientX: 100, clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(btn, { clientX: 200, clientY: 150, pointerId: 1 }) // past MOVE_THRESHOLD
    fireEvent.pointerUp(btn, { clientX: 200, clientY: 150, pointerId: 1 })
    fireEvent.click(btn)
    expect(onDrawRun).toHaveBeenCalledTimes(1)
    expect(onPinMoved).not.toHaveBeenCalled()
  })

  it('the pin tool reports normalized coords instead of clearing', () => {
    // Pin placement is no longer its own `placing` flag: it is the pin tool
    // clicking, on the same path every other drawing tool uses.
    const onDrawClick = vi.fn()
    const { onSelect } = renderCanvas({ tool: 'pin', onDrawClick })
    fireEvent.click(screen.getByTestId('map-canvas'), { clientX: 400, clientY: 300 })
    expect(onDrawClick).toHaveBeenCalledTimes(1)
    const [pt] = onDrawClick.mock.calls[0]
    expect(pt[0]).toBeCloseTo(0.5)
    expect(pt[1]).toBeCloseTo(0.5)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('takes no pin or text next to the map, but does take a corner', () => {
    // A border may run off the map, so its corners stop at the edge.
    const onDrawClick = vi.fn()
    for (const tool of ['pin', 'label', 'region'] as const) {
      const { unmount } = renderCanvas({ tool, onDrawClick })
      fireEvent.click(screen.getByTestId('map-canvas'), { clientX: 0, clientY: 300 })
      expect(onDrawClick).toHaveBeenCalledTimes(tool === 'region' ? 1 : 0)
      unmount()
    }
    expect(onDrawClick.mock.calls[0][0][0]).toBe(0)
  })

  // b/c get distinct names (brief's literal pins all default to "Frodo") so
  // the post-declustering assertion below can target the selected pin ('a')
  // unambiguously — see task-7-report.md for why this was adjusted.
  const dense = [
    pin({ id: 'a', x: 0.5, y: 0.5 }),
    pin({ id: 'b', x: 0.5005, y: 0.5, name: 'Bilbo' }),
    pin({ id: 'c', x: 0.5, y: 0.5005, name: 'Sam' }),
  ]

  it('clusters dense pins into a count chip', () => {
    renderCanvas({ pins: dense })
    expect(screen.getByRole('button', { name: '3 pins' })).toBeInTheDocument()
  })

  it('keeps the selected pin out of its cluster', () => {
    renderCanvas({ pins: dense, selectedId: 'a' })
    // With one member exempted the cell drops below minCluster: all singles.
    expect(screen.queryByRole('button', { name: /pins$/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Frodo' })).toBeInTheDocument()
  })

  it('renders the popover for the selected pin', () => {
    renderCanvas({
      selectedId: 'p1',
      renderPopover: (p) => <div>popover for {p.name}</div>,
    })
    expect(screen.getByRole('dialog', { name: 'Frodo' })).toHaveTextContent('popover for Frodo')
  })

  it('flips the popover above the pin and clamps it inside the viewport near an edge', () => {
    // Fit zoom on an 800x600 fallback viewport (see viewportSize's jsdom
    // fallback) puts this pin's screen position near the bottom-right
    // corner, past both POPOVER_W's right edge and POPOVER_EST_H's bottom.
    renderCanvas({
      pins: [pin({ x: 0.98, y: 0.98 })],
      selectedId: 'p1',
      renderPopover: (p) => <div>popover for {p.name}</div>,
    })
    const dialog = screen.getByRole('dialog', { name: 'Frodo' })
    expect(dialog).toHaveAttribute('data-flipped', 'true')
    expect(dialog.style.transform).toBe('translateY(-100%)')
    expect(parseFloat(dialog.style.left)).toBeLessThanOrEqual(800 - 288 - 8)
  })

  it('does not flip or clamp the popover for a centered pin', () => {
    renderCanvas({
      selectedId: 'p1',
      renderPopover: (p) => <div>popover for {p.name}</div>,
    })
    const dialog = screen.getByRole('dialog', { name: 'Frodo' })
    expect(dialog).not.toHaveAttribute('data-flipped')
    expect(dialog.style.transform).toBe('')
  })

  it('keeps the popover open when its own controls are clicked', () => {
    // The popover lives inside the canvas root, whose onClick treats any
    // click outside a pin as "background" and clears the selection. Form
    // controls inside the popover must not dismiss the thing they belong to.
    const { onSelect } = renderCanvas({
      selectedId: 'p1',
      renderPopover: () => (
        <div>
          <input aria-label="pin label" />
          <input type="checkbox" aria-label="hidden from public" />
        </div>
      ),
    })
    fireEvent.click(screen.getByLabelText('pin label'))
    fireEvent.click(screen.getByLabelText('hidden from public'))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('keeps the popover open when portaled popover UI is clicked', () => {
    // Base UI's Select renders its dropdown in a portal on document.body.
    // A portal escapes the DOM subtree but still bubbles through the React
    // tree, so the click lands here with a target that has no .map-popover
    // ancestor — the editor's own map-link and entity-type dropdowns.
    const { onSelect } = renderCanvas({
      selectedId: 'p1',
      renderPopover: () =>
        createPortal(<button type="button">Northern Reaches</button>, document.body),
    })
    fireEvent.click(screen.getByRole('button', { name: 'Northern Reaches' }))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('does not pan the map when a gesture starts inside the popover', () => {
    // Same root cause as above on the d3-zoom side: dragging to select text
    // in a popover input must not drag the map out from under it.
    renderCanvas({
      selectedId: 'p1',
      renderPopover: () => <input aria-label="pin label" />,
    })
    const layer = document.querySelector('[data-testid="map-canvas"] > div') as HTMLElement
    const before = layer.style.transform
    const input = screen.getByLabelText('pin label')
    // Two signals, both load-bearing. If d3-zoom's filter admits this gesture
    // it starts a pan (transform changes) AND reaches d3-drag, which reads
    // event.view.document — null for a synthetic event jsdom won't let us
    // give a real `view` — so it throws an unhandled TypeError that fails the
    // run. A rejected gesture produces neither.
    fireEvent.mouseDown(input, { clientX: 100, clientY: 100 })
    fireEvent.mouseMove(input, { clientX: 300, clientY: 250 })
    fireEvent.mouseUp(input, { clientX: 300, clientY: 250 })
    expect(layer.style.transform).toBe(before)
  })

  it('a drag does not also fire a click-select afterward', () => {
    const onPinMoved = vi.fn()
    const { onSelect } = renderCanvas({ draggable: true, onPinMoved })
    const btn = screen.getByRole('button', { name: 'Frodo' })
    // Real browsers fire pointerdown -> pointermove(s) -> pointerup -> click
    // on the same element, in that order, for a drag-then-release gesture.
    fireEvent.pointerDown(btn, { clientX: 100, clientY: 100 })
    fireEvent.pointerMove(btn, { clientX: 130, clientY: 100 }) // past MOVE_THRESHOLD
    fireEvent.pointerUp(btn, { clientX: 130, clientY: 100 })
    fireEvent.click(btn)
    expect(onPinMoved).toHaveBeenCalledTimes(1)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('a click with no movement still selects', () => {
    const onPinMoved = vi.fn()
    const { onSelect } = renderCanvas({ draggable: true, onPinMoved })
    const btn = screen.getByRole('button', { name: 'Frodo' })
    fireEvent.pointerDown(btn, { clientX: 100, clientY: 100 })
    fireEvent.pointerUp(btn, { clientX: 100, clientY: 100 })
    fireEvent.click(btn)
    expect(onPinMoved).not.toHaveBeenCalled()
    expect(onSelect).toHaveBeenCalledWith('p1')
  })

  it('live-follows the pointer: the dragged pin tracks under the cursor before release', () => {
    renderCanvas({ draggable: true, onPinMoved: vi.fn() })
    const btn = screen.getByRole('button', { name: 'Frodo' })
    // Fit view centers this 0.5/0.5 pin on the 800x600 jsdom fallback viewport.
    expect(parseFloat(btn.style.left)).toBeCloseTo(400, 3)
    expect(parseFloat(btn.style.top)).toBeCloseTo(300, 3)

    fireEvent.pointerDown(btn, { clientX: 100, clientY: 100 })
    fireEvent.pointerMove(btn, { clientX: 200, clientY: 150 }) // past MOVE_THRESHOLD

    // toNormalized(200,150) reprojected through the same transform lands the
    // marker back under the pointer — no waiting on a pointerup / PATCH.
    const moved = screen.getByRole('button', { name: 'Frodo' })
    expect(parseFloat(moved.style.left)).toBeCloseTo(200, 3)
    expect(parseFloat(moved.style.top)).toBeCloseTo(150, 3)
  })

  it('lifts the held pin (scale + shadow) and swaps to a grabbing cursor, shedding both on release', () => {
    renderCanvas({ draggable: true, onPinMoved: vi.fn() })
    const dotOf = (b: HTMLElement) => b.querySelector('[aria-hidden]') as HTMLElement

    const idle = screen.getByRole('button', { name: 'Frodo' })
    expect(idle.classList.contains('cursor-grab')).toBe(true)
    expect(idle.classList.contains('cursor-grabbing')).toBe(false)
    expect(dotOf(idle).classList.contains('scale-[1.4]')).toBe(false)

    fireEvent.pointerDown(idle, { clientX: 100, clientY: 100 })
    fireEvent.pointerMove(idle, { clientX: 200, clientY: 150 })

    const held = screen.getByRole('button', { name: 'Frodo' })
    expect(held.classList.contains('cursor-grabbing')).toBe(true)
    expect(held.classList.contains('cursor-grab')).toBe(false)
    expect(dotOf(held).classList.contains('scale-[1.4]')).toBe(true)
    expect(dotOf(held).classList.contains('shadow-lg')).toBe(true)

    fireEvent.pointerUp(held, { clientX: 200, clientY: 150 })

    const released = screen.getByRole('button', { name: 'Frodo' })
    expect(released.classList.contains('cursor-grabbing')).toBe(false)
    expect(released.classList.contains('cursor-grab')).toBe(true)
    expect(dotOf(released).classList.contains('scale-[1.4]')).toBe(false)
  })

  it('keeps the dropped pin at the drop point after release while the model still holds stale coords', () => {
    // The parent's optimistic cache patch runs in an async onMutate — it can
    // NEVER land in the same render flush as pointerup. If the canvas hands
    // authority back to the model immediately on release, the pin paints at
    // its stale stored position for the gap (the snap-back flicker).
    renderCanvas({ draggable: true, onPinMoved: vi.fn() })
    const btn = screen.getByRole('button', { name: 'Frodo' })
    fireEvent.pointerDown(btn, { clientX: 100, clientY: 100 })
    fireEvent.pointerMove(btn, { clientX: 200, clientY: 150 })
    fireEvent.pointerUp(btn, { clientX: 200, clientY: 150 })

    const after = screen.getByRole('button', { name: 'Frodo' })
    expect(parseFloat(after.style.left)).toBeCloseTo(200, 3)
    expect(parseFloat(after.style.top)).toBeCloseTo(150, 3)
  })

  it('hands the pin back to the model once its stored coords change after the drop', () => {
    // ...but the hold must release as soon as the model catches up (the
    // optimistic patch landing, or an error rollback making the revert
    // visible) — otherwise the pin would be stuck at the drop point forever.
    const canvasWith = (pins: CanvasPin[]) => (
      <div style={{ width: 800, height: 600 }}>
        <MapCanvas
          width={1000}
          height={500}
          imageUrl="/api/worlds/w1/maps/m1/render"
          pins={pins}
          shapes={[]}
          selectedId={null}
          onSelect={vi.fn()}
          draggable
          onPinMoved={vi.fn()}
        />
      </div>
    )
    const { rerender } = render(canvasWith([pin()]))
    const btn = screen.getByRole('button', { name: 'Frodo' })
    fireEvent.pointerDown(btn, { clientX: 100, clientY: 100 })
    fireEvent.pointerMove(btn, { clientX: 200, clientY: 150 })
    fireEvent.pointerUp(btn, { clientX: 200, clientY: 150 })

    // Model catches up (optimistic patch / rollback): stored coords change.
    rerender(canvasWith([pin({ x: 0.25, y: 0.25 })]))

    // Fit transform on the 800x600 jsdom fallback is translate(48,124)
    // scale(0.704): the pin projects from the MODEL again, not the drop pos.
    const after = screen.getByRole('button', { name: 'Frodo' })
    expect(parseFloat(after.style.left)).toBeCloseTo(48 + 0.704 * 0.25 * 1000, 3)
    expect(parseFloat(after.style.top)).toBeCloseTo(124 + 0.704 * 0.25 * 500, 3)
  })

  it('anchors the pin by the dot tip, not the full (label-inclusive) height', () => {
    // Regression guard for a hover feedback loop jsdom cannot reproduce
    // (no hit testing): after a drop the pointer rests exactly at the
    // anchor. With -translate-y-full, hover un-sr-only's the label INTO the
    // flex column above the anchor, re-arranging the button's box across
    // the pointer — Chromium then flips containment every recompute
    // (pointerenter/leave storm ≈30Hz: the drop flicker). Anchoring by the
    // dot's own height (-translate-y-3.5 = h-3.5) keeps the label-hidden
    // layout identical while a revealed label GROWS the box downward past
    // the pointer — hover can only ever add hit area, so it cannot
    // oscillate. Verified against real Chromium (339 boundary events/2.2s
    // before, none after).
    renderCanvas()
    const btn = screen.getByRole('button', { name: 'Frodo' })
    expect(btn.classList.contains('-translate-y-3.5')).toBe(true)
    expect(btn.classList.contains('-translate-y-full')).toBe(false)
  })

  it('gives idle pins no grab cursor when the canvas is not draggable', () => {
    renderCanvas()
    const btn = screen.getByRole('button', { name: 'Frodo' })
    expect(btn.classList.contains('cursor-grab')).toBe(false)
    expect(btn.classList.contains('cursor-grabbing')).toBe(false)
  })

  it('exposes an imperative handle that works in jsdom', () => {
    const handle = { current: null as MapCanvasHandle | null }
    function Host() {
      const ref = useRef<MapCanvasHandle>(null)
      useEffect(() => {
        handle.current = ref.current
      })
      return (
        <MapCanvas
          ref={ref}
          width={1000}
          height={500}
          imageUrl="x"
          pins={[pin()]}
          shapes={[]}
          selectedId={null}
          onSelect={() => {}}
        />
      )
    }
    render(<Host />)
    expect(handle.current).not.toBeNull() // populated after mount
    expect(() => {
      handle.current!.glideTo(0.5, 0.5)
      handle.current!.zoomIn()
      handle.current!.fit()
    }).not.toThrow()
  })
})

const region = (over: Partial<CanvasShape> = {}): CanvasShape => ({
  id: 'r1',
  kind: 'region',
  name: 'Valdric',
  color: '#c94f4f',
  fill: 'band',
  dashed: false,
  opacity: null,
  width: null,
  arrow: false,
  size: null,
  rotation: 0,
  showLabel: true,
  labelOffset: [0, 0],
  rings: [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  ],
  point: null,
  groupId: null,
  hidden: false,
  entityId: null,
  targetMapId: null,
  ...over,
})

describe('MapCanvas shape layer', () => {
  it('mounts the feature layer inside the zoom transform, not the screen layer', () => {
    renderCanvas({ shapes: [region()] })
    const layer = document.querySelector('[data-testid="feature-layer"]')!
    const transformed = layer.closest('[style*="scale"]')
    expect(transformed).not.toBeNull()
    // the pin layer is a SIBLING of the transformed div, so pins never scale
    expect(screen.getByRole('button', { name: 'Frodo' }).closest('[style*="scale"]')).toBeNull()
  })

  it('selects a region by clicking inside it', () => {
    const { onSelect } = renderCanvas({ shapes: [region()], pins: [] })
    fireEvent.click(screen.getByTestId('map-canvas'), { clientX: 400, clientY: 300 })
    expect(onSelect).toHaveBeenCalledWith('r1')
  })

  it('cycles front-to-back through overlapping regions on repeated clicks', () => {
    // Shapes arrive in paint order (back first), so the FIRST click takes the
    // topmost — then each click steps one layer down and wraps.
    const shapes = [region({ id: 'back' }), region({ id: 'middle' }), region({ id: 'front' })]
    const onSelect = vi.fn()
    const { rerender } = render(
      <div style={{ width: 800, height: 600 }}>
        <MapCanvas
          width={1000}
          height={500}
          imageUrl="/i"
          pins={[]}
          shapes={shapes}
          selectedId={null}
          onSelect={onSelect}
        />
      </div>,
    )
    const click = () =>
      fireEvent.click(screen.getByTestId('map-canvas'), { clientX: 400, clientY: 300 })
    click()
    expect(onSelect).toHaveBeenLastCalledWith('front')
    for (const [selected, expected] of [
      ['front', 'middle'],
      ['middle', 'back'],
      ['back', 'front'],
    ]) {
      rerender(
        <div style={{ width: 800, height: 600 }}>
          <MapCanvas
            width={1000}
            height={500}
            imageUrl="/i"
            pins={[]}
            shapes={shapes}
            selectedId={selected}
            onSelect={onSelect}
          />
        </div>,
      )
      click()
      expect(onSelect).toHaveBeenLastCalledWith(expected)
    }
  })

  it('clears the selection when the click misses every shape', () => {
    const { onSelect } = renderCanvas({
      shapes: [
        region({
          rings: [
            [
              [0, 0],
              [0.1, 0],
              [0.1, 0.1],
            ],
          ],
        }),
      ],
      pins: [],
    })
    fireEvent.click(screen.getByTestId('map-canvas'), { clientX: 700, clientY: 500 })
    expect(onSelect).toHaveBeenLastCalledWith(null)
  })

  it('a drawing tool reports clicks instead of selecting, with altKey and scale', () => {
    const onDrawClick = vi.fn()
    const { onSelect } = renderCanvas({
      shapes: [region()],
      pins: [],
      tool: 'region',
      onDrawClick,
    })
    fireEvent.click(screen.getByTestId('map-canvas'), {
      clientX: 400,
      clientY: 300,
      altKey: true,
    })
    expect(onSelect).not.toHaveBeenCalled()
    expect(onDrawClick).toHaveBeenCalledTimes(1)
    const [pt, ctx] = onDrawClick.mock.calls[0]
    expect(pt[0]).toBeGreaterThanOrEqual(0)
    expect(pt[0]).toBeLessThanOrEqual(1)
    expect(ctx.altKey).toBe(true)
    expect(typeof ctx.scale).toBe('number')
  })

  it('a press-drag-release in a drawing tool reports a freehand run, not a click', () => {
    const onDrawClick = vi.fn()
    const onDrawRun = vi.fn()
    renderCanvas({ pins: [], shapes: [], tool: 'region', onDrawClick, onDrawRun })
    const canvas = screen.getByTestId('map-canvas')
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 140, clientY: 120, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 180, clientY: 150, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 180, clientY: 150, pointerId: 1 })
    expect(onDrawRun).toHaveBeenCalledTimes(1)
    expect(onDrawRun.mock.calls[0][0].length).toBeGreaterThanOrEqual(3)
    expect(onDrawClick).not.toHaveBeenCalled()
  })

  it('a sub-threshold wobble stays a click', () => {
    const onDrawClick = vi.fn()
    const onDrawRun = vi.fn()
    renderCanvas({ pins: [], shapes: [], tool: 'region', onDrawClick, onDrawRun })
    const canvas = screen.getByTestId('map-canvas')
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 101, clientY: 101, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 101, clientY: 101, pointerId: 1 })
    fireEvent.click(canvas, { clientX: 101, clientY: 101 })
    expect(onDrawRun).not.toHaveBeenCalled()
    expect(onDrawClick).toHaveBeenCalledTimes(1)
  })

  it('passes the draft through to the feature layer', () => {
    renderCanvas({
      pins: [],
      shapes: [],
      tool: 'region',
      draft: {
        kind: 'region',
        pts: [
          [0, 0],
          [1, 0],
        ],
        snap: null,
      },
    })
    expect(document.querySelector('[data-draft-path]')).not.toBeNull()
  })

  it('shows a crosshair for every drawing tool and not for select', () => {
    renderCanvas({ pins: [], shapes: [], tool: 'region' })
    expect(screen.getByTestId('map-canvas').className).toContain('cursor-crosshair')
    document.body.innerHTML = ''
    renderCanvas({ pins: [], shapes: [] })
    expect(screen.getByTestId('map-canvas').className).not.toContain('cursor-crosshair')
  })

  it('ignores a non-primary press while drawing', () => {
    const onDrawRun = vi.fn()
    renderCanvas({ tool: 'region', onDrawRun })
    const canvas = screen.getByTestId('map-canvas')
    fireEvent.pointerDown(canvas, { button: 2, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(canvas, { clientX: 60, clientY: 60 })
    fireEvent.pointerUp(canvas, { clientX: 60, clientY: 60 })
    expect(onDrawRun).not.toHaveBeenCalled()
  })

  it('resets the run when the gesture is cancelled', () => {
    const onDrawMove = vi.fn()
    renderCanvas({ tool: 'region', onDrawMove })
    const canvas = screen.getByTestId('map-canvas')
    fireEvent.pointerDown(canvas, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerCancel(canvas)
    onDrawMove.mockClear()
    fireEvent.pointerMove(canvas, { clientX: 40, clientY: 40 })
    // hovering resumes: the snap preview is live again, not frozen
    expect(onDrawMove).toHaveBeenCalled()
  })
})

// The 1000x500 map on jsdom's 800x600 canvas: 704x352, 48 from the left and
// 124 from the top.
const at = (x: number, y: number) => ({ clientX: 48 + 704 * x, clientY: 124 + 352 * y })

/** Where the map is: from the left, from the top, and its zoom. */
const view = () =>
  /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/
    .exec(document.querySelector<HTMLElement>('[style*="scale"]')!.style.transform)!
    .slice(1)
    .map(Number)
/** d3 reads the window off the event, and jsdom takes none of ours for it. */
function mouse(target: Element | Document, type: string, init: MouseEventInit) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  Object.defineProperty(event, 'view', { value: window })
  fireEvent(target, event)
}
// After a drag, d3 swallows every click on the page until the next timer.
afterEach(() => new Promise((done) => setTimeout(done)))
/** Drags the background to the right by a tenth of the map: how far it went. */
function pan(button: number, keys: MouseEventInit = {}) {
  const canvas = screen.getByTestId('map-canvas')
  const [from] = view()
  fireEvent.pointerDown(canvas, { ...at(0.5, 0.5), button, ...keys })
  mouse(canvas, 'mousedown', { ...at(0.5, 0.5), button, ...keys })
  mouse(document, 'mousemove', at(0.6, 0.5))
  mouse(document, 'mouseup', { ...at(0.6, 0.5), button })
  fireEvent.pointerUp(canvas, { ...at(0.6, 0.5), button })
  return Math.round(view()[0] - from)
}

describe('MapCanvas editing', () => {
  const ring = [[0.2, 0.2], [0.6, 0.2], [0.6, 0.8]] as [number, number][]
  const selected = { pins: [], selectedId: 'r1', editable: true }

  function drag(from: { clientX: number; clientY: number }, to: typeof from, init = {}) {
    const canvas = screen.getByTestId('map-canvas')
    fireEvent.pointerDown(canvas, { ...from, ...init })
    fireEvent.pointerMove(canvas, { ...to, ...init })
    fireEvent.pointerUp(canvas, { ...to, ...init })
    fireEvent.click(canvas, to) // the browser sends one after a drag as well
  }

  it('a corner of the selected region follows the pointer and is reported once dropped', () => {
    const onShapeMoved = vi.fn()
    const { onSelect } = renderCanvas({ ...selected, shapes: [region({ rings: [ring] })], onShapeMoved })
    const canvas = screen.getByTestId('map-canvas')
    fireEvent.pointerDown(canvas, at(0.6, 0.2))
    fireEvent.pointerMove(canvas, at(0.75, 0.1))
    expect(document.querySelector('[data-outline="r1"]')!.getAttribute('d')).toContain('L750.00 50.00')
    expect(onShapeMoved).not.toHaveBeenCalled()
    fireEvent.pointerUp(canvas, at(0.75, 0.1))
    fireEvent.click(canvas, at(0.75, 0.1))
    expect(onShapeMoved).toHaveBeenCalledTimes(1)
    const [id, geometry] = onShapeMoved.mock.calls[0]
    expect(id).toBe('r1')
    expect(geometry.rings[0][0]).toEqual([0.2, 0.2])
    expect(geometry.rings[0][1][0]).toBeCloseTo(0.75)
    expect(geometry.rings[0][1][1]).toBeCloseTo(0.1)
    // It stays put until the stored shape follows, and the click selects nothing.
    expect(document.querySelector('[data-outline="r1"]')!.getAttribute('d')).toContain('L750.00 50.00')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('asks where the corner should snap to', () => {
    const onShapeMoved = vi.fn()
    const snapCorner = vi.fn(() => [0.5, 0.5] as [number, number])
    const path = region({ kind: 'path', rings: [ring] })
    renderCanvas({ ...selected, shapes: [path], onShapeMoved, snapCorner })
    drag(at(0.6, 0.8), at(0.51, 0.49), { altKey: true })
    expect(snapCorner).toHaveBeenLastCalledWith('r1', expect.anything(), { altKey: true, scale: 0.704 })
    expect(onShapeMoved).toHaveBeenCalledWith('r1', { pts: [ring[0], ring[1], [0.5, 0.5]] })
  })

  it('a selected text moves from where it was picked up', () => {
    const onShapeMoved = vi.fn()
    const text = region({ kind: 'label', name: 'The Grey Sea', rings: [], point: [0.5, 0.5], size: 40 })
    renderCanvas({ ...selected, shapes: [text], onShapeMoved })
    drag(at(0.42, 0.49), at(0.52, 0.29))
    const [, geometry] = onShapeMoved.mock.calls[0]
    expect(geometry.x).toBeCloseTo(0.6)
    expect(geometry.y).toBeCloseTo(0.3)
  })

  it.each([
    ['nothing is selected', { selectedId: null }, {}, at(0.6, 0.2)],
    ['it may not be edited', { editable: false }, {}, at(0.6, 0.2)],
    ['a finger does it', {}, { pointerType: 'touch' }, at(0.6, 0.2)],
    ['Ctrl is held', {}, { ctrlKey: true }, at(0.6, 0.2)],
    ['it starts inside the region', {}, {}, at(0.5, 0.4)],
  ])('moves no corner when %s', (_when, props, init, from) => {
    const onShapeMoved = vi.fn()
    renderCanvas({ ...selected, shapes: [region({ rings: [ring] })], onShapeMoved, ...props })
    drag(from, at(0.75, 0.1), init)
    expect(onShapeMoved).not.toHaveBeenCalled()
  })

  it('a double-click finishes the shape instead of adding another corner', () => {
    const [onDrawClick, onDrawFinish] = [vi.fn(), vi.fn()]
    renderCanvas({ pins: [], tool: 'path', onDrawClick, onDrawFinish })
    const canvas = screen.getByTestId('map-canvas')
    fireEvent.click(canvas, { ...at(0.5, 0.5), detail: 1 })
    fireEvent.click(canvas, { ...at(0.5, 0.5), detail: 2 })
    expect(onDrawClick).toHaveBeenCalledTimes(1)
    expect(onDrawFinish).toHaveBeenCalledTimes(1)
  })

  it('a double-click on a pin selects it, once', () => {
    const { onSelect } = renderCanvas()
    const pinButton = screen.getByRole('button', { name: 'Frodo' })
    fireEvent.click(pinButton, { detail: 1 })
    fireEvent.click(pinButton, { detail: 2 })
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('moves the map while drawing with the middle button or Space, not otherwise', () => {
    const onDrawRun = vi.fn()
    renderCanvas({ pins: [], tool: 'region', onDrawRun })
    const canvas = screen.getByTestId('map-canvas')
    expect(pan(0)).toBe(0)
    expect(pan(1)).toBe(70)

    fireEvent.pointerMove(canvas, at(0.5, 0.5)) // the pointer is over the map
    fireEvent.keyDown(document.body, { key: ' ' })
    expect(canvas.className).toContain('cursor-grab')
    expect(pan(0)).toBe(70)
    fireEvent.click(canvas, at(0.5, 0.5))
    fireEvent.keyUp(document.body, { key: ' ' })
    expect(canvas.className).toContain('cursor-crosshair')
    expect(pan(0)).toBe(0)
  })

  it('draws nothing from a stroke whose release got lost', () => {
    const onDrawRun = vi.fn()
    renderCanvas({ pins: [], tool: 'region', onDrawRun })
    const canvas = screen.getByTestId('map-canvas')
    const stray = () => {
      fireEvent.pointerDown(canvas, at(0.2, 0.2))
      fireEvent.pointerMove(canvas, at(0.4, 0.4))
    }
    stray()
    expect(pan(1)).toBe(70)
    stray()
    fireEvent.keyDown(document.body, { key: ' ' })
    expect(pan(0)).toBe(70)
    expect(onDrawRun).not.toHaveBeenCalled()
  })

  it('a corner follows only the pointer that picked it up', () => {
    const onShapeMoved = vi.fn()
    renderCanvas({ ...selected, shapes: [region({ rings: [ring] })], onShapeMoved })
    const canvas = screen.getByTestId('map-canvas')
    const [pen, finger] = [{ pointerId: 2 }, { pointerId: 3, pointerType: 'touch' }]
    const outline = () => document.querySelector('[data-outline="r1"]')!.getAttribute('d')
    const home = outline()

    // A finger that was there first leaves it alone.
    fireEvent.pointerDown(canvas, { ...at(0.1, 0.9), ...finger })
    fireEvent.pointerDown(canvas, { ...at(0.6, 0.2), ...pen })
    fireEvent.pointerMove(canvas, { ...at(0.75, 0.1), ...pen })
    fireEvent.pointerMove(canvas, { ...at(0.2, 0.9), ...finger })
    expect(outline()).toContain('L750.00 50.00')
    fireEvent.pointerUp(canvas, { ...at(0.2, 0.9), ...finger })
    expect(onShapeMoved).not.toHaveBeenCalled()

    // One put down later ends it, and the corner goes back.
    fireEvent.pointerDown(canvas, { ...at(0.1, 0.9), ...finger })
    expect(outline()).toBe(home)
    fireEvent.pointerMove(canvas, { ...at(0.2, 0.9), ...finger })
    fireEvent.pointerUp(canvas, { ...at(0.2, 0.9), ...finger })
    fireEvent.pointerUp(canvas, { ...at(0.75, 0.1), ...pen })
    expect(outline()).toBe(home)
    expect(onShapeMoved).not.toHaveBeenCalled()
  })

  it.each([
    ['corner', region({ rings: [ring] }), at(0.6, 0.2)],
    ['text', region({ kind: 'label', name: 'The Grey Sea', rings: [], point: [0.5, 0.5], size: 40 }), at(0.5, 0.5)],
  ])('a %s is let go when its own pointer is taken away, and saved once when released', (_what, shape, from) => {
    const onShapeMoved = vi.fn()
    renderCanvas({ ...selected, shapes: [shape], onShapeMoved })
    const canvas = screen.getByTestId('map-canvas')
    const [pen, finger] = [{ pointerId: 2 }, { pointerId: 3, pointerType: 'touch' }]
    const pickUp = () => {
      fireEvent.pointerDown(canvas, { ...from, ...pen })
      fireEvent.pointerMove(canvas, { ...at(0.75, 0.1), ...pen })
      expect(canvas.className).toContain('cursor-grabbing')
    }

    for (const takeAway of [fireEvent.pointerCancel, fireEvent.lostPointerCapture]) {
      pickUp()
      takeAway(canvas, pen)
      expect(canvas.className).not.toContain('cursor-grabbing')
      fireEvent.pointerUp(canvas, { ...at(0.75, 0.1), ...pen })
    }
    expect(onShapeMoved).not.toHaveBeenCalled()

    pickUp()
    fireEvent.pointerCancel(canvas, finger)
    fireEvent.lostPointerCapture(canvas, finger)
    fireEvent.pointerUp(canvas, { ...at(0.75, 0.1), ...pen })
    fireEvent.lostPointerCapture(canvas, pen)
    expect(onShapeMoved).toHaveBeenCalledTimes(1)
  })

  it('leaves Space alone while typing, and away from the map', () => {
    render(<input aria-label="search" />)
    renderCanvas({ pins: [], tool: 'region' })
    const canvas = screen.getByTestId('map-canvas')
    expect(fireEvent.keyDown(document.body, { key: ' ' })).toBe(true) // not over the map
    fireEvent.pointerMove(canvas, at(0.5, 0.5))
    expect(fireEvent.keyDown(screen.getByLabelText('search'), { key: ' ' })).toBe(true)
    expect(canvas.className).toContain('cursor-crosshair')
  })
})

describe('MapCanvas moved by hand', () => {
  const pinButton = (name = 'Frodo') => screen.getByRole('button', { name })
  const place = (el: HTMLElement) => [parseFloat(el.style.left), parseFloat(el.style.top)].map(Math.round)

  it.each([
    ['a finger', { pointerType: 'touch' }],
    ['the right button', { button: 2 }],
    ['the middle button', { button: 1 }],
    ['a press with Ctrl', { ctrlKey: true }],
  ])('%s moves no pin', (_what, init) => {
    const onPinMoved = vi.fn()
    renderCanvas({ draggable: true, onPinMoved })
    const before = place(pinButton())
    fireEvent.pointerDown(pinButton(), { ...at(0.5, 0.5), ...init })
    fireEvent.pointerMove(pinButton(), { ...at(0.6, 0.6), ...init })
    expect(place(pinButton())).toEqual(before)
    fireEvent.pointerUp(pinButton(), { ...at(0.6, 0.6), ...init })
    expect(onPinMoved).not.toHaveBeenCalled()
  })

  // Opening the menu in the middle of a drag does the second.
  it.each([
    ['the system', fireEvent.pointerCancel],
    ['another element', fireEvent.lostPointerCapture],
  ])('a pin whose pointer was taken by %s goes back, and stays there', (_what, takeAway) => {
    const onPinMoved = vi.fn()
    renderCanvas({ draggable: true, onPinMoved })
    const before = place(pinButton())
    fireEvent.pointerDown(pinButton(), at(0.5, 0.5))
    fireEvent.pointerMove(pinButton(), at(0.6, 0.6))
    takeAway(pinButton())
    expect(place(pinButton())).toEqual(before)
    fireEvent.pointerMove(pinButton(), at(0.7, 0.7))
    fireEvent.pointerUp(pinButton(), at(0.7, 0.7))
    expect(place(pinButton())).toEqual(before)
    expect(onPinMoved).not.toHaveBeenCalled()
  })

  it('a pin that is released is moved once, and its card stays closed', () => {
    const onPinMoved = vi.fn()
    const { onSelect } = renderCanvas({ draggable: true, onPinMoved })
    fireEvent.pointerDown(pinButton(), at(0.5, 0.5))
    fireEvent.pointerMove(pinButton(), at(0.6, 0.6))
    fireEvent.pointerUp(pinButton(), at(0.6, 0.6))
    fireEvent.lostPointerCapture(pinButton()) // after every release
    fireEvent.click(pinButton())
    expect(onPinMoved).toHaveBeenCalledTimes(1)
    expect(place(pinButton())).toEqual([470, 335])
    expect(onSelect).not.toHaveBeenCalled()
  })

  /** What d3 listens to, for a finger that is alone on the screen. */
  function touch(target: Element, type: string, where: { clientX: number; clientY: number }) {
    const changedTouches = [{ identifier: 1, target, ...where } as unknown as Touch]
    const touches = type === 'touchend' ? [] : changedTouches
    fireEvent(target, new TouchEvent(type, { bubbles: true, cancelable: true, touches, changedTouches }))
  }
  function swipe(pointerType: string) {
    const from = view()
    fireEvent.pointerDown(pinButton(), { ...at(0.5, 0.5), pointerType })
    touch(pinButton(), 'touchstart', at(0.5, 0.5))
    fireEvent.pointerMove(pinButton(), { ...at(0.6, 0.5), pointerType })
    touch(pinButton(), 'touchmove', at(0.6, 0.5))
    fireEvent.pointerUp(pinButton(), { ...at(0.6, 0.5), pointerType })
    touch(pinButton(), 'touchend', at(0.6, 0.5))
    return Math.round(view()[0] - from[0])
  }

  it('a finger on a pin moves the map, a pen moves the pin', () => {
    const onPinMoved = vi.fn()
    renderCanvas({ draggable: true, onPinMoved })
    expect(swipe('touch')).toBe(70)
    expect(onPinMoved).not.toHaveBeenCalled()
    // A pen sends touches as well.
    expect(swipe('pen')).toBe(0)
    expect(onPinMoved).toHaveBeenCalledTimes(1)
  })

  it('the map goes on following a finger whose pin has gone', () => {
    const canvas = (pins: CanvasPin[]) => (
      <MapCanvas width={1000} height={500} imageUrl="x" pins={pins} shapes={[]} selectedId={null}
        onSelect={() => {}} />
    )
    const { rerender } = render(canvas([pin()]))
    const [[from], button] = [view(), pinButton()]
    touch(button, 'touchstart', at(0.5, 0.5))
    touch(button, 'touchmove', at(0.55, 0.5))
    rerender(canvas([]))
    touch(button, 'touchmove', at(0.6, 0.5))
    expect(Math.round(view()[0] - from)).toBe(70)
    touch(button, 'touchend', at(0.6, 0.5))
    touch(button, 'touchmove', at(0.7, 0.5))
    expect(Math.round(view()[0] - from)).toBe(70)
  })

  describe('by a pen, with a finger near', () => {
    const two = [pin(), pin({ id: 'p2', name: 'Bilbo', x: 0.2, y: 0.2 })]
    const pen = { pointerType: 'pen', pointerId: 2 }
    const finger = { pointerType: 'touch', pointerId: 3 }

    function setUp() {
      const onPinMoved = vi.fn()
      const { onSelect } = renderCanvas({ pins: two, draggable: true, onPinMoved })
      const [frodo, bilbo] = [pinButton(), pinButton('Bilbo')]
      return { onPinMoved, onSelect, frodo, bilbo, home: place(frodo) }
    }
    function pickUp(button: HTMLElement) {
      fireEvent.pointerDown(button, { ...at(0.5, 0.5), ...pen })
      fireEvent.pointerMove(button, { ...at(0.6, 0.6), ...pen })
      expect(place(button)).toEqual([470, 335])
    }

    it('a tap opens a card right after the pen has moved a pin', () => {
      const { onPinMoved, onSelect, frodo, bilbo } = setUp()
      pickUp(frodo)
      fireEvent.pointerUp(frodo, { ...at(0.6, 0.6), ...pen }) // no click follows, as with a mouse
      expect(onPinMoved).toHaveBeenCalledTimes(1)
      fireEvent.pointerDown(bilbo, { ...at(0.2, 0.2), ...finger })
      fireEvent.pointerUp(bilbo, { ...at(0.2, 0.2), ...finger })
      fireEvent.click(bilbo)
      expect(onSelect).toHaveBeenCalledWith('p2')
    })

    it('a finger moves the map, not the pin whose release got lost', () => {
      const { onPinMoved, frodo, home } = setUp()
      pickUp(frodo)
      expect(swipe('touch')).toBe(70)
      expect(place(frodo)).toEqual([home[0] + 70, home[1]])
      expect(onPinMoved).not.toHaveBeenCalled()
    })

    it.each(['on another pin', 'next to it'])('a finger put down %s ends the drag, and the pin goes back', (where) => {
      const { onPinMoved, frodo, bilbo, home } = setUp()
      const target = where === 'on another pin' ? bilbo : screen.getByTestId('map-canvas')
      pickUp(frodo)
      fireEvent.pointerDown(target, { ...at(0.2, 0.2), ...finger })
      expect(place(frodo)).toEqual(home)
      fireEvent.pointerMove(target, { ...at(0.3, 0.3), ...finger })
      fireEvent.pointerMove(frodo, { ...at(0.7, 0.7), ...pen })
      fireEvent.pointerUp(target, { ...at(0.3, 0.3), ...finger })
      fireEvent.pointerUp(frodo, { ...at(0.7, 0.7), ...pen })
      expect(place(frodo)).toEqual(home)
      expect(onPinMoved).not.toHaveBeenCalled()
    })

    it('a finger that was there first leaves the drag alone', () => {
      const { onPinMoved, onSelect, frodo, bilbo } = setUp()
      fireEvent.pointerDown(bilbo, { ...at(0.2, 0.2), ...finger })
      pickUp(frodo)
      fireEvent.pointerMove(bilbo, { ...at(0.21, 0.21), ...finger })
      expect(place(frodo)).toEqual([470, 335])
      fireEvent.pointerUp(bilbo, { ...at(0.21, 0.21), ...finger })
      fireEvent.click(bilbo)
      expect(onSelect).toHaveBeenCalledWith('p2')
      fireEvent.pointerCancel(bilbo, finger) // or the system takes it away
      fireEvent.lostPointerCapture(bilbo, finger)
      expect(place(frodo)).toEqual([470, 335])
      fireEvent.pointerUp(frodo, { ...at(0.6, 0.6), ...pen })
      expect(onPinMoved).toHaveBeenCalledTimes(1)
      const [id, { x, y }] = onPinMoved.mock.calls[0]
      expect([id, x.toFixed(2), y.toFixed(2)]).toEqual(['p1', '0.60', '0.60'])
    })
  })

  it('a pin stays in sight while it is dragged over others, and joins them once it is stored there', () => {
    const [bilbo, sam] = [pin({ id: 'a', name: 'Bilbo' }), pin({ id: 'z', name: 'Sam', x: 0.505 })]
    const canvas = (moved: CanvasPin) => (
      <MapCanvas width={1000} height={500} imageUrl="x" pins={[bilbo, moved, sam]} shapes={[]}
        selectedId={null} onSelect={() => {}} draggable onPinMoved={onPinMoved} />
    )
    const onPinMoved = vi.fn()
    const { rerender } = render(canvas(pin({ x: 0.1, y: 0.1 })))
    const names = () => [...document.querySelectorAll('.map-pin')].map((el) => el.getAttribute('aria-label'))
    const [button, before] = [pinButton(), names()]
    fireEvent.pointerDown(button, at(0.1, 0.1))
    fireEvent.pointerMove(button, at(0.51, 0.51))
    // In the same place in the page too: a button that's moved loses the pointer.
    expect(names()).toEqual(before)
    fireEvent.pointerUp(button, at(0.51, 0.51))
    expect(onPinMoved).toHaveBeenCalledTimes(1)
    expect(names()).toEqual(before)
    rerender(canvas(pin({ x: 0.51, y: 0.51 })))
    expect(names()).toEqual(['3 pins'])
  })

  it('a finger on a pin draws nothing and moves nothing while drawing', () => {
    renderCanvas({ draggable: true, tool: 'region' })
    expect(swipe('touch')).toBe(0)
  })

  it('the right button does not move the map, whatever the tool', () => {
    const { unmount } = renderCanvas({ pins: [] })
    expect(pan(0)).toBe(70)
    expect(pan(1)).toBe(70)
    expect(pan(2)).toBe(0)
    unmount()
    renderCanvas({ pins: [], tool: 'region' })
    fireEvent.pointerMove(screen.getByTestId('map-canvas'), at(0.5, 0.5))
    fireEvent.keyDown(document.body, { key: ' ' })
    expect(pan(2)).toBe(0)
    expect(pan(0)).toBe(70)
  })

  it('a press with Ctrl does not move the map, whatever the tool', () => {
    // On a Mac it opens the menu, as the right button does.
    const { unmount } = renderCanvas({ pins: [] })
    expect(pan(0, { ctrlKey: true })).toBe(0)
    expect(pan(0, { metaKey: true })).toBe(70)
    unmount()
    renderCanvas({ pins: [], tool: 'region' })
    fireEvent.pointerMove(screen.getByTestId('map-canvas'), at(0.5, 0.5))
    fireEvent.keyDown(document.body, { key: ' ' })
    expect(pan(0, { ctrlKey: true })).toBe(0)
  })

  it('the wheel zooms over a pin, but not over its card', () => {
    renderCanvas({ selectedId: 'p1', renderPopover: () => <p>The card</p> })
    const [, , before] = view()
    fireEvent.wheel(screen.getByText('The card'), { deltaY: -100, ...at(0.5, 0.5) })
    expect(view()[2]).toBe(before)
    fireEvent.wheel(pinButton(), { deltaY: -100, ...at(0.5, 0.5) })
    const [, , after] = view()
    expect(after).toBeGreaterThan(before)
    // A pinch on a trackpad.
    fireEvent.wheel(pinButton(), { deltaY: -10, ctrlKey: true, ...at(0.5, 0.5) })
    expect(view()[2]).toBeGreaterThan(after)
  })
})

describe('MapCanvas with the keyboard', () => {
  // jsdom only guesses at :focus-visible, and not from the last key or click.
  let byKeyboard = true
  beforeEach(() => {
    byKeyboard = true
    const { matches } = Element.prototype
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector) {
      return selector === ':focus-visible' ? byKeyboard : matches.call(this, selector)
    })
  })
  afterEach(() => vi.restoreAllMocks())

  const [near, far] = [pin({ id: 'a', name: 'Near' }), pin({ id: 'b', name: 'Far', x: 0.95, y: 0.9 })]
  const place = (el: HTMLElement) => [parseFloat(el.style.left), parseFloat(el.style.top)].map(Math.round)

  function zoomedIn(props: Partial<React.ComponentProps<typeof MapCanvas>> = {}) {
    renderCanvas({ pins: [near, far], ...props })
    for (let i = 0; i < 4; i++)
      fireEvent.wheel(screen.getByTestId('map-canvas'), { deltaY: -250, ...at(0.5, 0.5) })
    return view()
  }

  it('shows a pin that gets the focus, at the same zoom', async () => {
    const [x, y, k] = zoomedIn()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Near' })).toHaveFocus()
    expect(view()).toEqual([x, y, k]) // it was there already

    await userEvent.tab()
    const button = screen.getByRole('button', { name: 'Far' })
    expect(button).toHaveFocus()
    expect(place(button)).toEqual([400, 300])
    expect(view()[2]).toBe(k)
  })

  it('shows a group of pins that gets the focus, which keeps it', async () => {
    const three = ['b', 'c', 'd'].map((id) => ({ ...far, id }))
    const [, , k] = zoomedIn({ pins: [near, ...three] })
    await userEvent.tab()
    await userEvent.tab()
    const group = screen.getByRole('button', { name: '3 pins' })
    expect(group).toHaveFocus()
    expect(place(group)).toEqual([400, 300])
    expect(view()[2]).toBe(k)
  })

  it('shows the pin when the focus goes into its card', async () => {
    zoomedIn({ selectedId: 'b', renderPopover: () => <button type="button">Open entity</button> })
    act(() => screen.getByRole('button', { name: 'Open entity' }).focus())
    expect(place(screen.getByRole('button', { name: 'Far' }))).toEqual([400, 300])
  })

  it('stays put when a click gives the focus, or coming back to the window', () => {
    const before = zoomedIn()
    const button = screen.getByRole('button', { name: 'Far' })
    byKeyboard = false
    act(() => button.focus())
    expect(view()).toEqual(before)

    // The browser gives it back to where it was, as if by keyboard.
    byKeyboard = true
    fireEvent.blur(button)
    fireEvent.focus(button)
    expect(view()).toEqual(before)
  })
})

describe('MapCanvas in a canvas that changes size', () => {
  afterEach(() => vi.unstubAllGlobals())

  function setUp() {
    let changed = () => {}
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { changed = callback }
      observe() {}
      disconnect() {}
    })
    const handle = { current: null as MapCanvasHandle | null }
    render(
      <MapCanvas ref={handle} width={1000} height={500} imageUrl="x" pins={[]} shapes={[]}
        selectedId={null} onSelect={() => {}} />,
    )
    const canvas = screen.getByTestId('map-canvas')
    const resize = (w: number, h: number) =>
      act(() => {
        Object.defineProperty(canvas, 'clientWidth', { value: w, configurable: true })
        Object.defineProperty(canvas, 'clientHeight', { value: h, configurable: true })
        changed()
      })
    return { handle, resize, canvas }
  }

  it('fits the map again', () => {
    const { resize } = setUp()
    expect(view()).toEqual([48, 124, 0.704])
    resize(596, 600)
    expect(view()).toEqual([48, 175, 0.5])
  })

  it('keeps showing what it glided to', () => {
    const { handle, resize } = setUp()
    act(() => handle.current!.glideTo(0.25, 0.5))
    expect(view()).toEqual([150, 50, 1])
    resize(600, 600)
    expect(view()).toEqual([50, 50, 1])
  })

  it('keeps the middle in the middle once someone has moved the map', () => {
    const { resize, canvas } = setUp()
    fireEvent.wheel(canvas, { deltaY: -100, ...at(0.5, 0.5) })
    const [x, y, k] = view()
    expect(k).toBeGreaterThan(0.704)
    resize(600, 500)
    const after = view()
    expect(after[0]).toBeCloseTo(x - 100)
    expect(after[1]).toBeCloseTo(y - 50)
    expect(after[2]).toBe(k)
  })
})
