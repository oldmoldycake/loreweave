/** The draw state machine: idle -> drawing -> committed.
 *
 * ONE tool, and the gesture picks the mode (spec decision 6): a click drops a
 * corner, a press-and-drag traces freehand and appends the simplified run to
 * the SAME path. Photoshop's lasso and Figma's pen both behave this way, so it
 * needs no explanation. Esc cancels, Backspace removes the last vertex, Enter
 * or a click on the first vertex closes.
 *
 * Pure and immutable: every transition returns a new state, so React holds it
 * in useState and the tests drive it without a pointer. */

import type { Pt } from './mapData'
import {
  CLOSE_RADIUS_PX,
  MOVE_THRESHOLD,
  screenDistance,
  simplify,
  simplifyTolerance,
} from './geometry'

export type DrawKind = 'region' | 'path'

export type DrawState = {
  kind: DrawKind
  pts: Pt[]
  status: 'drawing' | 'committed' | 'cancelled'
}

type SizeContext = { width: number; height: number; scale: number }

const MIN_POINTS: Record<DrawKind, number> = { region: 3, path: 2 }

/** A vertex this close to the previous one is a double-click artefact or a
 * run's first sample landing on the corner that started it. */
const DUPLICATE_EPSILON = 1e-9

function samePoint(a: Pt, b: Pt): boolean {
  return Math.abs(a[0] - b[0]) < DUPLICATE_EPSILON && Math.abs(a[1] - b[1]) < DUPLICATE_EPSILON
}

export function beginDraw(kind: DrawKind): DrawState {
  return { kind, pts: [], status: 'drawing' }
}

export function addVertex(state: DrawState, pt: Pt): DrawState {
  if (state.status !== 'drawing') return state
  const last = state.pts[state.pts.length - 1]
  if (last !== undefined && samePoint(last, pt)) return state
  return { ...state, pts: [...state.pts, pt] }
}

/** Append a freehand run. `raw` is the pointer trail in normalized coords; it
 * is thinned by RDP at the CURRENT zoom, so a trace made zoomed-in keeps the
 * detail the user could actually see. Releasing ends the run, not the shape —
 * the next click or drag continues the same path. */
export function appendRun(state: DrawState, raw: Pt[], ctx: SizeContext): DrawState {
  if (state.status !== 'drawing' || raw.length === 0) return state
  const thinned = simplify(raw, simplifyTolerance(ctx.width, ctx.height, ctx.scale))
  const last = state.pts[state.pts.length - 1]
  const appended =
    last !== undefined && thinned.length > 0 && samePoint(last, thinned[0])
      ? thinned.slice(1)
      : thinned
  return { ...state, pts: [...state.pts, ...appended] }
}

export function removeLastVertex(state: DrawState): DrawState {
  if (state.status !== 'drawing' || state.pts.length === 0) return state
  return { ...state, pts: state.pts.slice(0, -1) }
}

export function cancelDraw(state: DrawState): DrawState {
  return { ...state, pts: [], status: 'cancelled' }
}

export function canCommit(state: DrawState): boolean {
  return state.pts.length >= MIN_POINTS[state.kind]
}

/** Close a region. A no-op below three points rather than an error: the user is
 * mid-shape, and swallowing the Enter is kinder than an error toast. */
export function closeRing(state: DrawState): DrawState {
  if (state.kind !== 'region' || state.status !== 'drawing' || !canCommit(state)) return state
  return { ...state, status: 'committed' }
}

export function commitPath(state: DrawState): DrawState {
  if (state.kind !== 'path' || state.status !== 'drawing' || !canCommit(state)) return state
  return { ...state, status: 'committed' }
}

/** True when a click at `pt` lands on the ring's FIRST vertex and closing is
 * legal. Paths are never closable — a road is not a ring. */
export function isClosingClick(state: DrawState, pt: Pt, ctx: SizeContext): boolean {
  if (state.kind !== 'region' || state.status !== 'drawing' || !canCommit(state)) return false
  const first = state.pts[0]
  return screenDistance(pt, first, ctx.width, ctx.height, ctx.scale) <= CLOSE_RADIUS_PX
}

/** Did this pointer gesture travel far enough to be a freehand drag rather than
 * a click? Uses the same MOVE_THRESHOLD MapCanvas applies to pin drags, so an
 * accidental 2px wobble while clicking still drops a corner (the risk the
 * drawing mockup called out). */
export function isDragGesture(fromX: number, fromY: number, toX: number, toY: number): boolean {
  return Math.hypot(toX - fromX, toY - fromY) > MOVE_THRESHOLD
}
