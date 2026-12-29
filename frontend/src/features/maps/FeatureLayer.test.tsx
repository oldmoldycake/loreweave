import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { FeatureLayer } from './FeatureLayer'
import type { CanvasShape, Pt } from './mapData'

const RING: Pt[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
]

const shape = (over: Partial<CanvasShape> = {}): CanvasShape => ({
  id: 's1',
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
  rings: [RING],
  point: null,
  groupId: null,
  hidden: false,
  entityId: null,
  targetMapId: null,
  ...over,
})

function renderLayer(props: Partial<React.ComponentProps<typeof FeatureLayer>> = {}) {
  return render(
    <FeatureLayer width={1000} height={500} shapes={[shape()]} selectedId={null} {...props} />,
  )
}

describe('FeatureLayer', () => {
  it('never intercepts pointer events — hit-testing is done in JS', () => {
    renderLayer()
    const svg = document.querySelector('[data-testid="feature-layer"]')!
    expect(svg.getAttribute('width')).toBe('1000')
    expect(svg.getAttribute('height')).toBe('500')
    expect(svg.getAttribute('class')).toContain('pointer-events-none')
  })

  it('places geometry in WORLD pixels, so the zoom transform positions it', () => {
    renderLayer()
    const outline = document.querySelector('[data-outline="s1"]')!
    // 1x1 normalized ring on a 1000x500 map
    expect(outline.getAttribute('d')).toBe('M0.00 0.00 L1000.00 0.00 L1000.00 500.00 L0.00 500.00 Z')
  })

  it('keeps lines, dashes and handles the same size on screen at any zoom', () => {
    const onScreen = (scale: number) => {
      const { unmount } = renderLayer({
        shapes: [shape({ dashed: true })],
        selectedId: 's1',
        editable: true,
        scale,
        draft: { kind: 'path', pts: [[0, 0], [1, 1]], snap: [0, 0] },
      })
      const sizes = (selector: string, attribute: string) =>
        Array.from(document.querySelectorAll(selector)).map((el) =>
          el.getAttribute(attribute)!.split(' ').map((n) => Math.round(Number(n) * scale * 10) / 10),
        )
      const all = [
        sizes('[data-band] path', 'stroke-width'),
        sizes('[data-outline]', 'stroke-width'),
        sizes('[data-outline]', 'stroke-dasharray'),
        sizes('[data-vertex-handle]', 'width'),
        sizes('[data-draft-path]', 'stroke-width'),
        sizes('[data-draft-vertex]', 'height'),
        sizes('[data-snap-indicator]', 'r'),
      ]
      unmount()
      return all
    }
    const normal = onScreen(1)
    expect(normal[0]).toEqual([[46], [22], [9]])
    expect(onScreen(0.25)).toEqual(normal)
    expect(onScreen(8)).toEqual(normal)
  })

  it('makes a selected line thicker, however thick it is', () => {
    const width = () =>
      Number(document.querySelector('[data-outline="s1"]')!.getAttribute('stroke-width'))
    const wide = [shape({ kind: 'path', width: 12 })]
    const { unmount } = renderLayer({ shapes: wide })
    expect(width()).toBe(12)
    unmount()
    renderLayer({ shapes: wide, selectedId: 's1' })
    expect(width()).toBeGreaterThan(12)
  })

  it('sizes a name by the map, unless it has a size of its own', () => {
    const size = () => document.querySelector('[data-shape-label="s1"]')!.getAttribute('font-size')
    const { rerender } = renderLayer()
    expect(size()).toBe('15')
    rerender(<FeatureLayer width={4000} height={2000} shapes={[shape()]} selectedId={null} />)
    expect(size()).toBe('60')
    rerender(
      <FeatureLayer width={4000} height={2000} shapes={[shape({ size: 20 })]} selectedId={null} />,
    )
    expect(size()).toBe('20')
  })

  it('outlines a name with what contrasts with it', () => {
    const outline = (color: string) => {
      const { unmount } = renderLayer({ shapes: [shape({ color })] })
      const stroke = document.querySelector('[data-shape-label="s1"]')!.getAttribute('stroke')
      unmount()
      return stroke
    }
    expect(outline('#7a1f1f')).toBe('#ffffff')
    expect(outline('#f5e6a0')).toBe('#14192b')
    expect(outline('var(--color-ink-muted)')).toBe('var(--color-ground)')
  })

  it('band fill is three clipped strokes plus a thin outline', () => {
    renderLayer()
    const bands = document.querySelectorAll('[data-band="s1"] path')
    expect(bands).toHaveLength(3)
    expect(Array.from(bands).map((p) => p.getAttribute('stroke-width'))).toEqual(['46', '22', '9'])
    expect(document.querySelector('[data-band="s1"]')!.getAttribute('clip-path')).toBe(
      'url(#lw-clip-s1)',
    )
    expect(document.querySelector('#lw-clip-s1')).not.toBeNull()
    // no flat wash in band mode — that is the whole point
    expect(document.querySelector('[data-flat="s1"]')).toBeNull()
    expect(document.querySelector('[data-outline="s1"]')).not.toBeNull()
  })

  it('flat fill is one washed path with even-odd, and no bands', () => {
    renderLayer({ shapes: [shape({ fill: 'flat', opacity: 0.3 })] })
    const flat = document.querySelector('[data-flat="s1"]')!
    expect(flat.getAttribute('fill')).toBe('#c94f4f')
    expect(flat.getAttribute('fill-opacity')).toBe('0.3')
    expect(flat.getAttribute('fill-rule')).toBe('evenodd')
    expect(document.querySelector('[data-band="s1"]')).toBeNull()
  })

  it('none fill is the outline alone', () => {
    renderLayer({ shapes: [shape({ fill: 'none' })] })
    expect(document.querySelector('[data-band="s1"]')).toBeNull()
    expect(document.querySelector('[data-flat="s1"]')).toBeNull()
    expect(document.querySelector('[data-outline="s1"]')).not.toBeNull()
  })

  it('renders holes as extra subpaths so even-odd punches them out', () => {
    const hole: Pt[] = [
      [0.4, 0.4],
      [0.6, 0.4],
      [0.6, 0.6],
      [0.4, 0.6],
    ]
    renderLayer({ shapes: [shape({ fill: 'flat', rings: [RING, hole] })] })
    const d = document.querySelector('[data-flat="s1"]')!.getAttribute('d')!
    expect(d.match(/Z/g)).toHaveLength(2)
  })

  it('dashes a dashed border', () => {
    renderLayer({ shapes: [shape({ dashed: true })] })
    expect(document.querySelector('[data-outline="s1"]')!.getAttribute('stroke-dasharray')).toBe(
      '9 5',
    )
  })

  it('labels a region at its centroid plus the stored offset, and honours showLabel', () => {
    renderLayer()
    const text = document.querySelector('[data-shape-label="s1"]')!
    expect(text.textContent).toBe('Valdric')
    expect(text.getAttribute('x')).toBe('500.00') // centroid of the full-width ring
    expect(text.getAttribute('y')).toBe('250.00')

    document.body.innerHTML = ''
    renderLayer({ shapes: [shape({ labelOffset: [0.1, -0.2] })] })
    expect(document.querySelector('[data-shape-label="s1"]')!.getAttribute('x')).toBe('600.00')

    document.body.innerHTML = ''
    renderLayer({ shapes: [shape({ showLabel: false })] })
    expect(document.querySelector('[data-shape-label="s1"]')).toBeNull()
  })

  it('draws a path open, with its width, and an arrow marker only when asked', () => {
    renderLayer({
      shapes: [
        shape({
          id: 'p1',
          kind: 'path',
          rings: [
            [
              [0, 0],
              [1, 1],
            ],
          ],
          width: 4,
          arrow: true,
        }),
      ],
    })
    const outline = document.querySelector('[data-outline="p1"]')!
    expect(outline.getAttribute('d')).toBe('M0.00 0.00 L1000.00 500.00')
    expect(outline.getAttribute('d')).not.toContain('Z')
    expect(outline.getAttribute('stroke-width')).toBe('4')
    expect(outline.getAttribute('marker-end')).toBe('url(#lw-arrow-p1)')
    expect(document.querySelector('#lw-arrow-p1')).not.toBeNull()

    document.body.innerHTML = ''
    renderLayer({
      shapes: [
        shape({
          id: 'p1',
          kind: 'path',
          rings: [
            [
              [0, 0],
              [1, 1],
            ],
          ],
        }),
      ],
    })
    expect(document.querySelector('[data-outline="p1"]')!.getAttribute('marker-end')).toBeNull()
  })

  it('renders a label feature as text at its own point, rotated', () => {
    renderLayer({
      shapes: [
        shape({ id: 't1', kind: 'label', name: 'The Waste', point: [0.5, 0.5], rotation: -12 }),
      ],
    })
    const text = document.querySelector('[data-shape-label="t1"]')!
    expect(text.textContent).toBe('The Waste')
    expect(text.getAttribute('transform')).toBe('rotate(-12 500.00 250.00)')
  })

  it('shows vertex handles for the selected shape only', () => {
    renderLayer({ shapes: [shape(), shape({ id: 's2' })], selectedId: 's2', editable: true })
    expect(document.querySelectorAll('[data-vertex-handle="s1"]')).toHaveLength(0)
    expect(document.querySelectorAll('[data-vertex-handle="s2"]')).toHaveLength(4)
    expect(document.querySelector('[data-feature-id="s2"]')!.getAttribute('data-selected')).toBe(
      'true',
    )
  })

  it('draws vertex handles only when editable — selection alone must not summon editor chrome', () => {
    // Vertex handles are an EDITING affordance. The public canvas selects
    // features too (clicking a region opens its card), so a selected shape
    // with no `editable` prop must render no handles at all.
    const { rerender } = renderLayer({ selectedId: 's1' })
    expect(document.querySelectorAll('[data-vertex-handle]')).toHaveLength(0)

    rerender(
      <FeatureLayer width={1000} height={500} shapes={[shape()]} selectedId="s1" editable />,
    )
    expect(document.querySelectorAll('[data-vertex-handle]').length).toBeGreaterThan(0)
  })

  it('draws the in-progress shape with its vertices and the snap target', () => {
    renderLayer({
      draft: {
        kind: 'region',
        pts: [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
        snap: [0, 0],
      },
    })
    const draft = document.querySelector('[data-draft-path]')!
    expect(draft.getAttribute('d')).toBe('M0.00 0.00 L1000.00 0.00 L1000.00 500.00')
    expect(document.querySelectorAll('[data-draft-vertex]')).toHaveLength(3)
    const indicator = document.querySelector('[data-snap-indicator]')!
    expect(indicator.getAttribute('cx')).toBe('0.00')
    expect(indicator.getAttribute('cy')).toBe('0.00')
  })

  it("draws the handles last, so a neighbour's border can't cover them", () => {
    renderLayer({ shapes: [shape(), shape({ id: 'front' })], selectedId: 's1', editable: true })
    const front = document.querySelector('[data-outline="front"]')!
    const handle = document.querySelector('[data-vertex-handle="s1"]')!
    expect(front.compareDocumentPosition(handle)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('shows the snap target before the first corner is placed', () => {
    renderLayer({ draft: { kind: 'region', pts: [], snap: [0.5, 0.5] } })
    expect(document.querySelector('[data-snap-indicator]')).not.toBeNull()
    expect(document.querySelector('[data-draft-path]')).toBeNull()
  })

  it('draws nothing extra when not drawing', () => {
    renderLayer()
    expect(document.querySelector('[data-draft-path]')).toBeNull()
    expect(document.querySelector('[data-snap-indicator]')).toBeNull()
  })

  it('renders shapes in the order given — the backend already z-ordered them', () => {
    renderLayer({ shapes: [shape({ id: 'back' }), shape({ id: 'front' })] })
    const ids = Array.from(document.querySelectorAll('[data-feature-id]')).map((g) =>
      g.getAttribute('data-feature-id'),
    )
    expect(ids).toEqual(['back', 'front'])
  })
})
