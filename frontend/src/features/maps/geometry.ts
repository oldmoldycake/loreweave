/** Pure map geometry. Normalized [0,1] coordinates in, normalized or world
 * pixels out — no DOM, no React, no d3 transform object, so every hard part of
 * drawing (simplification, snapping, borrowing, hit-testing) is unit-testable
 * the way clustering.ts is.
 *
 * "Screen" distances take the map's intrinsic width/height plus the current
 * zoom scale, because a normalized unit is a different number of pixels on a
 * 4000x1000 map than on a square one, and different again at 4x zoom. */

import type { Pt } from './mapData'

export type { Pt }

/** Pointer travel that separates a click from a drag. Lives here rather than in
 * MapCanvas so the draw controller can share it: one tool where the GESTURE
 * picks the mode (spec decision 6) needs both sides reading the same number. */
export const MOVE_THRESHOLD = 3
/** New vertices magnet to any existing vertex or edge within this many SCREEN
 * pixels. On by default; Alt suppresses (spec decision 7). */
export const SNAP_RADIUS_PX = 10
/** Freehand simplification tolerance, in screen pixels at the current zoom. */
export const SIMPLIFY_PX = 2
/** Clicking this close to the first vertex closes the ring. */
export const CLOSE_RADIUS_PX = 10

export type SnapContext = {
  width: number
  height: number
  scale: number
  radiusPx?: number
}

export type SnapCandidate = {
  id: string
  /** Regions: outer ring first, later rings are holes. Paths: one entry. */
  rings: Pt[][]
  /** Regions are closed; a path must not snap across its imaginary end-to-start
   * segment. */
  closed: boolean
}

export type SnapHit = {
  /** The neighbour's coordinate, NOT the pointer's — copying it exactly is what
   * makes a shared border watertight. */
  pt: Pt
  featureId: string
  ringIndex: number
  /** For a vertex hit, its index. For an edge hit, the index of the vertex the
   * edge STARTS at, which is what borrowRun needs. */
  vertexIndex: number
  onVertex: boolean
}

export function toScreen(pt: Pt, width: number, height: number): Pt {
  return [pt[0] * width, pt[1] * height]
}

export function screenDistance(a: Pt, b: Pt, width: number, height: number, scale: number): number {
  return Math.hypot((a[0] - b[0]) * width * scale, (a[1] - b[1]) * height * scale)
}

export function simplifyTolerance(width: number, height: number, scale: number): number {
  // SIMPLIFY_PX expressed in normalized units at this zoom: zoom in and the
  // tolerance tightens, so a trace made at 4x keeps the detail you could see.
  return SIMPLIFY_PX / (scale * Math.max(width, height))
}

function perpendicularDistance(pt: Pt, from: Pt, to: Pt): number {
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  if (dx === 0 && dy === 0) return Math.hypot(pt[0] - from[0], pt[1] - from[1])
  const numerator = Math.abs(dy * (pt[0] - from[0]) - dx * (pt[1] - from[1]))
  return numerator / Math.hypot(dx, dy)
}

/** Ramer–Douglas–Peucker. Keeps a SUBSET of the input points — it never
 * invents a coordinate, so a simplified freehand run still lies on the trail
 * the user drew. Iterative rather than recursive: a 5000-point trail from a
 * slow drag would blow the stack otherwise. */
export function simplify(pts: Pt[], tolerance: number): Pt[] {
  if (pts.length <= 2) return [...pts]
  const keep = new Array<boolean>(pts.length).fill(false)
  keep[0] = true
  keep[pts.length - 1] = true
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length > 0) {
    const [first, last] = stack.pop()!
    let maxDistance = 0
    let farthest = -1
    for (let i = first + 1; i < last; i++) {
      const distance = perpendicularDistance(pts[i], pts[first], pts[last])
      if (distance > maxDistance) {
        maxDistance = distance
        farthest = i
      }
    }
    if (farthest !== -1 && maxDistance > tolerance) {
      keep[farthest] = true
      stack.push([first, farthest], [farthest, last])
    }
  }
  return pts.filter((_, i) => keep[i])
}

/** Area-weighted polygon centroid — the label anchor. A vertex mean would drift
 * toward whichever edge happens to carry more handles. */
export function centroid(ring: Pt[]): Pt {
  let twiceArea = 0
  let cx = 0
  let cy = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const cross = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
    twiceArea += cross
    cx += (ring[j][0] + ring[i][0]) * cross
    cy += (ring[j][1] + ring[i][1]) * cross
  }
  if (twiceArea === 0) {
    // Collinear or empty: no area to weight by, so use the mean.
    const n = ring.length || 1
    return [
      ring.reduce((sum, p) => sum + p[0], 0) / n,
      ring.reduce((sum, p) => sum + p[1], 0) / n,
    ]
  }
  return [cx / (3 * twiceArea), cy / (3 * twiceArea)]
}

/** Ray-casting, even-odd across ALL rings — which gives holes for free: a point
 * inside the outer ring and inside one hole crosses an even number of edges and
 * reads as outside. */
export function pointInPolygon(pt: Pt, rings: Pt[][]): boolean {
  let inside = false
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]
      const [xj, yj] = ring[j]
      const straddles = yi > pt[1] !== yj > pt[1]
      if (straddles && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside
    }
  }
  return inside
}

function projectOnSegment(pt: Pt, a: Pt, b: Pt): Pt {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return a
  const t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / lengthSquared))
  return [a[0] + t * dx, a[1] + t * dy]
}

export function nearestSnap(
  pt: Pt,
  candidates: SnapCandidate[],
  { width, height, scale, radiusPx = SNAP_RADIUS_PX }: SnapContext,
): SnapHit | null {
  // Collected rather than folded into a running best: a `let best` mutated only
  // inside this closure gets narrowed to `null` by TS's control-flow analysis,
  // so the rest-spread at the end would fail to compile.
  const hits: (SnapHit & { distance: number })[] = []
  const consider = (hit: SnapHit, distance: number) => {
    if (distance <= radiusPx) hits.push({ ...hit, distance })
  }
  for (const candidate of candidates) {
    candidate.rings.forEach((ring, ringIndex) => {
      ring.forEach((vertex, vertexIndex) => {
        consider(
          { pt: vertex, featureId: candidate.id, ringIndex, vertexIndex, onVertex: true },
          screenDistance(pt, vertex, width, height, scale),
        )
      })
      const edgeCount = candidate.closed ? ring.length : ring.length - 1
      for (let i = 0; i < edgeCount; i++) {
        const projected = projectOnSegment(pt, ring[i], ring[(i + 1) % ring.length])
        consider(
          { pt: projected, featureId: candidate.id, ringIndex, vertexIndex: i, onVertex: false },
          screenDistance(pt, projected, width, height, scale),
        )
      }
    })
  }
  if (hits.length === 0) return null
  // A vertex in range beats ANY edge, even a nearer one: landing on an existing
  // corner is what lets borrowRun copy a whole run later, and an edge hit 2px
  // closer would silently cost you that. Standard vector-editor precedence.
  const vertexHits = hits.filter((h) => h.onVertex)
  const pool = vertexHits.length > 0 ? vertexHits : hits
  const best = pool.reduce((a, b) => (b.distance < a.distance ? b : a))
  const { distance: _distance, ...hit } = best
  return hit
}

/** Snapping is ON by default and Alt suppresses it — the Figma/Illustrator
 * convention rather than LegendKeeper's hold-Ctrl-to-snap, because watertight
 * is the normal case for a national border and freehand-anywhere is the
 * exception (spec decision 7). */
export function snapPoint(
  pt: Pt,
  candidates: SnapCandidate[],
  ctx: SnapContext,
  altKey: boolean,
): SnapHit | null {
  if (altKey) return null
  return nearestSnap(pt, candidates, ctx)
}

/** The vertex run between two indices on a neighbour's ring, INCLUSIVE of both
 * ends, taking whichever traversal is shorter (forward breaks a tie). Drop two
 * vertices on the same neighbouring border and the whole run between them is
 * copied vertex-for-vertex, so a shared border is never traced twice and there
 * are no hairline gaps to re-fix every time either side moves. */
export function borrowRun(ring: Pt[], fromIndex: number, toIndex: number): Pt[] {
  const n = ring.length
  if (n === 0) return []
  const forward: Pt[] = []
  for (let i = fromIndex; ; i = (i + 1) % n) {
    forward.push(ring[i])
    if (i === toIndex) break
  }
  const backward: Pt[] = []
  for (let i = fromIndex; ; i = (i - 1 + n) % n) {
    backward.push(ring[i])
    if (i === toIndex) break
  }
  return backward.length < forward.length ? backward : forward
}

/** Is `pt` on this shape? Closed shapes hit on their interior OR within
 * `tolerancePx` of the boundary — the boundary clause matters because a
 * `fill: none` region has no interior to click. Open shapes (paths) hit only
 * near the line, and never across their imaginary end-to-start closure. */
export function hitTestRings(
  pt: Pt,
  rings: Pt[][],
  closed: boolean,
  { width, height, scale }: SnapContext,
  tolerancePx = 8,
): boolean {
  if (closed && pointInPolygon(pt, rings)) return true
  for (const ring of rings) {
    const edgeCount = closed ? ring.length : ring.length - 1
    for (let i = 0; i < edgeCount; i++) {
      const projected = projectOnSegment(pt, ring[i], ring[(i + 1) % ring.length])
      if (screenDistance(pt, projected, width, height, scale) <= tolerancePx) return true
    }
  }
  return false
}

export function ptsToPath(pts: Pt[], width: number, height: number, close = false): string {
  if (pts.length === 0) return ''
  const d = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${(p[0] * width).toFixed(2)} ${(p[1] * height).toFixed(2)}`)
    .join(' ')
  return close ? `${d} Z` : d
}

export function ringsToPath(rings: Pt[][], width: number, height: number): string {
  return rings
    .map((ring) => ptsToPath(ring, width, height, true))
    .filter((d) => d !== '')
    .join(' ')
}
