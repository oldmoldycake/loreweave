import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MapCanvas, type MapCanvasHandle } from './MapCanvas'
import type { CanvasPin } from './mapData'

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

  it('placing mode reports normalized coords instead of clearing', () => {
    const onPlace = vi.fn()
    const { onSelect } = renderCanvas({ placing: true, onPlace })
    fireEvent.click(screen.getByTestId('map-canvas'), { clientX: 0, clientY: 0 })
    expect(onPlace).toHaveBeenCalledTimes(1)
    const pos = onPlace.mock.calls[0][0]
    expect(pos.x).toBeGreaterThanOrEqual(0)
    expect(pos.x).toBeLessThanOrEqual(1)
    expect(onSelect).not.toHaveBeenCalled()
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
          selectedId={null}
          onSelect={() => {}}
        />
      )
    }
    render(<Host />)
    expect(handle.current).not.toBeNull() // populated after mount
    expect(() => {
      handle.current!.glideToPin('p1')
      handle.current!.zoomIn()
      handle.current!.fit()
    }).not.toThrow()
  })
})
