import { describe, expect, it } from 'vitest'
import type { Pt } from './mapData'
import {
  borrowRun,
  centroid,
  defaultTextSize,
  handleAt,
  handleIndexes,
  hitTestRings,
  hitTestText,
  nearestSnap,
  pointInPolygon,
  ringsToPath,
  screenDistance,
  shapeAnchor,
  simplify,
  simplifyTolerance,
  snapPoint,
  SNAP_RADIUS_PX,
} from './geometry'

// A 1000x1000 map at 1:1 makes one normalized unit 1000 screen px, so a
// 0.01 offset is 10px — exactly the snap radius. Square on purpose: aspect
// distortion is a separate concern, tested explicitly below.
const CTX = { width: 1000, height: 1000, scale: 1 }

describe('simplify', () => {
  it('drops collinear midpoints without moving the endpoints', () => {
    const line: Pt[] = [
      [0, 0],
      [0.25, 0.25],
      [0.5, 0.5],
      [0.75, 0.75],
      [1, 1],
    ]
    expect(simplify(line, 0.001)).toEqual([
      [0, 0],
      [1, 1],
    ])
  })

  it('keeps a corner that exceeds the tolerance and drops noise below it', () => {
    // The two midpoints sit ~0.0007 off the segments their neighbours span —
    // well under the tolerance — while the centre corner is 0.5 off the
    // endpoint baseline. Noise drops, the corner stays.
    const noisy: Pt[] = [
      [0, 0],
      [0.25, 0.249],
      [0.5, 0.5],
      [0.75, 0.251],
      [1, 0],
    ]
    const simplified = simplify(noisy, 0.01)
    expect(simplified.length).toBeLessThan(noisy.length)
    expect(simplified[0]).toEqual([0, 0])
    expect(simplified[simplified.length - 1]).toEqual([1, 0])
    expect(simplified).toContainEqual([0.5, 0.5]) // the real corner survives
  })

  it('thins a dense freehand trail hard while preserving its shape', () => {
    // 200 raw points along a shallow arc — the mockup's "200 points in, noise
    // removed on commit" case.
    const raw: Pt[] = Array.from({ length: 200 }, (_, i) => {
      const t = i / 199
      return [t, 0.5 + Math.sin(t * Math.PI) * 0.2] as Pt
    })
    const simplified = simplify(raw, simplifyTolerance(1000, 1000, 1))
    expect(simplified.length).toBeGreaterThan(2)
    expect(simplified.length).toBeLessThan(30)
    // every kept point is one of the originals — simplification never invents
    expect(simplified.every((p) => raw.some((r) => r[0] === p[0] && r[1] === p[1]))).toBe(true)
  })

  it('passes degenerate inputs straight through', () => {
    expect(simplify([], 0.01)).toEqual([])
    expect(simplify([[0.5, 0.5]], 0.01)).toEqual([[0.5, 0.5]])
    expect(
      simplify(
        [
          [0, 0],
          [1, 1],
        ],
        0.01,
      ),
    ).toEqual([
      [0, 0],
      [1, 1],
    ])
  })

  it('tightens tolerance as you zoom in, so a zoomed trace keeps more detail', () => {
    expect(simplifyTolerance(1000, 1000, 4)).toBeLessThan(simplifyTolerance(1000, 1000, 1))
  })
})

describe('pointInPolygon', () => {
  const square: Pt[] = [
    [0.1, 0.1],
    [0.9, 0.1],
    [0.9, 0.9],
    [0.1, 0.9],
  ]
  // An L: the notch at the top-right must read as OUTSIDE.
  const concave: Pt[] = [
    [0.1, 0.1],
    [0.5, 0.1],
    [0.5, 0.5],
    [0.9, 0.5],
    [0.9, 0.9],
    [0.1, 0.9],
  ]
  const hole: Pt[] = [
    [0.4, 0.4],
    [0.6, 0.4],
    [0.6, 0.6],
    [0.4, 0.6],
  ]

  it('handles a simple ring', () => {
    expect(pointInPolygon([0.5, 0.5], [square])).toBe(true)
    expect(pointInPolygon([0.05, 0.5], [square])).toBe(false)
    expect(pointInPolygon([0.95, 0.95], [square])).toBe(false)
  })

  it('handles a concave ring', () => {
    expect(pointInPolygon([0.2, 0.2], [concave])).toBe(true)
    expect(pointInPolygon([0.7, 0.7], [concave])).toBe(true)
    expect(pointInPolygon([0.7, 0.2], [concave])).toBe(false) // the notch
  })

  it('treats later rings as holes', () => {
    expect(pointInPolygon([0.5, 0.5], [square, hole])).toBe(false)
    expect(pointInPolygon([0.2, 0.2], [square, hole])).toBe(true)
    expect(pointInPolygon([0.45, 0.2], [square, hole])).toBe(true)
  })

  it('is false for an empty or degenerate shape', () => {
    expect(pointInPolygon([0.5, 0.5], [])).toBe(false)
    expect(
      pointInPolygon(
        [0.5, 0.5],
        [
          [
            [0, 0],
            [1, 1],
          ],
        ],
      ),
    ).toBe(false)
  })
})

describe('centroid', () => {
  it('is the centre of a square', () => {
    const c = centroid([
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ])
    expect(c[0]).toBeCloseTo(0.5)
    expect(c[1]).toBeCloseTo(0.5)
  })

  it('is area-weighted, not vertex-averaged', () => {
    // Three vertices bunched on the left would drag a vertex mean below 0.5.
    const c = centroid([
      [0, 0],
      [0, 0.5],
      [0, 1],
      [1, 1],
      [1, 0],
    ])
    expect(c[0]).toBeCloseTo(0.5)
  })

  it('falls back to the mean for a collinear ring', () => {
    const c = centroid([
      [0, 0],
      [0.5, 0.5],
      [1, 1],
    ])
    expect(c[0]).toBeCloseTo(0.5)
    expect(c[1]).toBeCloseTo(0.5)
  })
})

describe('screenDistance', () => {
  it('scales with zoom and respects the image aspect', () => {
    expect(screenDistance([0, 0], [0.01, 0], 1000, 1000, 1)).toBeCloseTo(10)
    expect(screenDistance([0, 0], [0.01, 0], 1000, 1000, 2)).toBeCloseTo(20)
    // a wide image: the same normalized dx is more pixels
    expect(screenDistance([0, 0], [0.01, 0], 4000, 1000, 1)).toBeCloseTo(40)
  })
})

describe('nearestSnap', () => {
  const neighbour = {
    id: 'valdric',
    closed: true,
    rings: [
      [
        [0.2, 0.2],
        [0.8, 0.2],
        [0.8, 0.8],
        [0.2, 0.8],
      ] as Pt[],
    ],
  }

  it('snaps to a vertex inside the radius and returns its exact coordinates', () => {
    const hit = nearestSnap([0.205, 0.203], [neighbour], CTX)
    expect(hit).not.toBeNull()
    expect(hit!.onVertex).toBe(true)
    expect(hit!.vertexIndex).toBe(0)
    // the BORROWED coordinate, not the pointer's — that is what makes the
    // shared border watertight
    expect(hit!.pt).toEqual([0.2, 0.2])
  })

  it('returns null outside the radius', () => {
    expect(nearestSnap([0.5, 0.5], [neighbour], CTX)).toBeNull()
    // Straight out from the corner, clear of the edges: 0.02 normalized =
    // 20px at scale 1, past the 10px radius.
    expect(nearestSnap([0.2, 0.18], [neighbour], CTX)).toBeNull()
  })

  it('widens in normalized terms as you zoom out and narrows as you zoom in', () => {
    // The radius is a SCREEN distance, so a point 30px away at scale 1 is
    // within 10px once the map is at 0.25x.
    const far: Pt = [0.2, 0.17]
    expect(nearestSnap(far, [neighbour], CTX)).toBeNull()
    expect(nearestSnap(far, [neighbour], { ...CTX, scale: 0.25 })).not.toBeNull()
  })

  it('snaps to a point ON an edge when no vertex is near', () => {
    const hit = nearestSnap([0.5, 0.205], [neighbour], CTX)
    expect(hit).not.toBeNull()
    expect(hit!.onVertex).toBe(false)
    expect(hit!.pt[0]).toBeCloseTo(0.5)
    expect(hit!.pt[1]).toBeCloseTo(0.2)
    expect(hit!.vertexIndex).toBe(0) // the edge STARTING at vertex 0
  })

  it('prefers a vertex over an edge at the same distance', () => {
    // Directly outside the corner: the corner and both edges are equidistant.
    const hit = nearestSnap([0.2 - 0.005, 0.2 - 0.005], [neighbour], CTX)
    expect(hit!.onVertex).toBe(true)
  })

  it('never closes an open path across its ends', () => {
    const road = {
      id: 'road',
      closed: false,
      rings: [
        [
          [0.1, 0.1],
          [0.9, 0.1],
        ] as Pt[],
      ],
    }
    // Midway along the imaginary closing segment back to the start.
    expect(nearestSnap([0.5, 0.1], [road], CTX)).not.toBeNull() // the real edge
    const openEnd = nearestSnap([0.5, 0.9], [road], CTX)
    expect(openEnd).toBeNull()
  })

  it('respects an explicit radius override', () => {
    expect(nearestSnap([0.2, 0.17], [neighbour], { ...CTX, radiusPx: 40 })).not.toBeNull()
  })

  it('exposes 10px as the default radius', () => {
    expect(SNAP_RADIUS_PX).toBe(10)
  })
})

describe('snapPoint', () => {
  const neighbour = {
    id: 'valdric',
    closed: true,
    rings: [
      [
        [0.2, 0.2],
        [0.8, 0.2],
        [0.8, 0.8],
        [0.2, 0.8],
      ] as Pt[],
    ],
  }

  it('snaps by default', () => {
    expect(snapPoint([0.205, 0.203], [neighbour], CTX, false)?.pt).toEqual([0.2, 0.2])
  })

  it('is suppressed by Alt', () => {
    // Figma/Illustrator convention: on by default, Alt to escape it — not
    // LegendKeeper's hold-Ctrl-to-snap.
    expect(snapPoint([0.205, 0.203], [neighbour], CTX, true)).toBeNull()
  })
})

describe('borrowRun', () => {
  const ring: Pt[] = [
    [0, 0],
    [1, 0],
    [1, 0.5],
    [1, 1],
    [0, 1],
  ]

  it('copies the run between two vertices inclusive, vertex for vertex', () => {
    expect(borrowRun(ring, 1, 3)).toEqual([
      [1, 0],
      [1, 0.5],
      [1, 1],
    ])
  })

  it('wraps around the end of the ring', () => {
    expect(borrowRun(ring, 4, 1)).toEqual([
      [0, 1],
      [0, 0],
      [1, 0],
    ])
  })

  it('takes the shorter traversal, so a neighbour is never circumnavigated', () => {
    // 3 -> 1 backward is [3,2,1]; forward would be [3,4,0,1].
    expect(borrowRun(ring, 3, 1)).toEqual([
      [1, 1],
      [1, 0.5],
      [1, 0],
    ])
  })

  it('produces vertices IDENTICAL to the neighbour, which is the whole point', () => {
    const borrowed = borrowRun(ring, 1, 3)
    expect(borrowed.every((p, i) => p === ring[i + 1])).toBe(true)
  })

  it('is a single point when both ends are the same vertex', () => {
    expect(borrowRun(ring, 2, 2)).toEqual([[1, 0.5]])
  })
})

describe('ringsToPath', () => {
  it('emits one closed subpath per ring, in world pixels', () => {
    const d = ringsToPath(
      [
        [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
        [
          [0.2, 0.2],
          [0.4, 0.2],
          [0.4, 0.4],
        ],
      ],
      100,
      200,
    )
    expect(d).toBe(
      'M0.00 0.00 L100.00 0.00 L100.00 200.00 Z M20.00 40.00 L40.00 40.00 L40.00 80.00 Z',
    )
  })

  it('is empty for no rings', () => {
    expect(ringsToPath([], 100, 100)).toBe('')
  })
})

describe('hitTestRings', () => {
  const square: Pt[] = [
    [0.2, 0.2],
    [0.8, 0.2],
    [0.8, 0.8],
    [0.2, 0.8],
  ]

  it('hits the interior of a closed shape', () => {
    expect(hitTestRings([0.5, 0.5], [square], true, CTX)).toBe(true)
    expect(hitTestRings([0.05, 0.05], [square], true, CTX)).toBe(false)
  })

  it('hits the OUTLINE of a closed shape, so an outline-only region stays clickable', () => {
    // 3px outside the top edge: outside the polygon, but on its border.
    expect(hitTestRings([0.5, 0.197], [square], true, CTX)).toBe(true)
  })

  it('hits an open path only near the line', () => {
    const road: Pt[] = [
      [0.1, 0.5],
      [0.9, 0.5],
    ]
    expect(hitTestRings([0.5, 0.503], [road], false, CTX)).toBe(true)
    expect(hitTestRings([0.5, 0.6], [road], false, CTX)).toBe(false)
    // never fills: a point "inside" the imaginary closure is not a hit
    expect(
      hitTestRings(
        [0.5, 0.5],
        [
          [
            [0.1, 0.4],
            [0.9, 0.4],
            [0.9, 0.6],
          ],
        ],
        false,
        CTX,
      ),
    ).toBe(false)
  })

  it('misses a hole', () => {
    const hole: Pt[] = [
      [0.4, 0.4],
      [0.6, 0.4],
      [0.6, 0.6],
      [0.4, 0.6],
    ]
    expect(hitTestRings([0.5, 0.5], [square, hole], true, CTX)).toBe(false)
    expect(hitTestRings([0.3, 0.3], [square, hole], true, CTX)).toBe(true)
  })
})

describe('handles', () => {
  // 100 corners, 1 px apart at this zoom
  const traced: Pt[] = Array.from({ length: 100 }, (_, i) => [i / 1000, 0.5])
  const view = { width: 1000, height: 1000, scale: 1 }

  it('leaves room between them, and brings out more when zoomed in', () => {
    const shown = handleIndexes(traced, view)
    expect(shown[0]).toBe(0)
    expect(shown.length).toBeLessThan(10)
    expect(handleIndexes(traced, { ...view, scale: 20 })).toHaveLength(100)
  })

  it('finds the nearest one within reach, holes included', () => {
    const rings: Pt[][] = [
      [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9]],
      [[0.5, 0.5], [0.6, 0.5], [0.6, 0.6]],
    ]
    expect(handleAt([0.601, 0.503], rings, view)).toEqual({ ringIndex: 1, vertexIndex: 1 })
    expect(handleAt([0.65, 0.5], rings, view)).toBeNull()
  })

  it("doesn't find a corner that has no handle", () => {
    expect(handleAt(traced[5], [traced], view)).toEqual({ ringIndex: 0, vertexIndex: 0 })
  })
})

describe('text on the map', () => {
  it('is as big on a large image as on a small one', () => {
    expect(defaultTextSize(1000, 500)).toBe(15)
    expect(defaultTextSize(2600, 4000)).toBe(60)
  })

  const text = { name: 'The Grey Sea', point: [0.5, 0.5] as Pt, size: 40, rotation: 0 }
  const view = { width: 1000, height: 1000, scale: 1 }

  it('is hit on its letters, not just in the middle', () => {
    expect(hitTestText([0.4, 0.49], text, view)).toBe(true)
    expect(hitTestText([0.3, 0.49], text, view)).toBe(false) // left of it
    expect(hitTestText([0.5, 0.44], text, view)).toBe(false) // above it
    expect(hitTestText([0.5, 0.54], text, view)).toBe(false) // below it
  })

  it('is hit where it is after turning', () => {
    const upright = { ...text, rotation: 90 }
    expect(hitTestText([0.51, 0.4], upright, view)).toBe(true)
    expect(hitTestText([0.4, 0.49], upright, view)).toBe(false)
  })
})

describe('shapeAnchor', () => {
  it('is halfway along a line, by length', () => {
    const line = { kind: 'path' as const, point: null, rings: [[[0, 0], [0.1, 0], [1, 0]]] as Pt[][] }
    expect(shapeAnchor(line, 1000, 500)![0]).toBeCloseTo(0.5)
    const two = { ...line, rings: [[[0.2, 0.2], [0.4, 0.8]]] as Pt[][] }
    const [x, y] = shapeAnchor(two, 1000, 500)!
    expect(x).toBeCloseTo(0.3)
    expect(y).toBeCloseTo(0.5)
  })

  it('copes with a line that has no length', () => {
    const dot = { kind: 'path' as const, point: null, rings: [[[0.3, 0.3], [0.3, 0.3]]] as Pt[][] }
    expect(shapeAnchor(dot, 1000, 500)).toEqual([0.3, 0.3])
  })
})
