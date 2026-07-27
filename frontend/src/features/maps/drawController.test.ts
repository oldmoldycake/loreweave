import { describe, expect, it } from 'vitest'
import type { Pt } from './mapData'
import {
  addVertex,
  appendRun,
  beginDraw,
  canCommit,
  cancelDraw,
  closeRing,
  commitPath,
  isClosingClick,
  isDragGesture,
  removeLastVertex,
} from './drawController'

const CTX = { width: 1000, height: 1000, scale: 1 }

describe('drawController', () => {
  it('starts empty and drawing', () => {
    const state = beginDraw('region')
    expect(state).toEqual({ kind: 'region', pts: [], status: 'drawing' })
    expect(canCommit(state)).toBe(false)
  })

  it('click-only path: each click commits one corner', () => {
    let state = beginDraw('region')
    for (const pt of [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.9, 0.9],
    ] as Pt[])
      state = addVertex(state, pt)
    expect(state.pts).toEqual([
      [0.1, 0.1],
      [0.9, 0.1],
      [0.9, 0.9],
    ])
    expect(canCommit(state)).toBe(true) // a region needs 3
    expect(closeRing(state).status).toBe('committed')
  })

  it('drag-only path: a freehand run is simplified and appended', () => {
    const raw: Pt[] = Array.from({ length: 100 }, (_, i) => [i / 99, 0.5])
    const state = appendRun(beginDraw('path'), raw, CTX)
    // a straight run collapses to its endpoints
    expect(state.pts).toEqual([
      [0, 0.5],
      [1, 0.5],
    ])
    expect(state.status).toBe('drawing') // release ends the RUN, not the shape
  })

  it('mixed path: clicked corners and dragged runs land on one path, in order', () => {
    let state = beginDraw('region')
    state = addVertex(state, [0.1, 0.1])
    state = addVertex(state, [0.5, 0.1])
    state = appendRun(
      state,
      [
        [0.5, 0.1],
        [0.7, 0.3],
        [0.9, 0.5],
      ],
      CTX,
    )
    state = addVertex(state, [0.1, 0.9])
    expect(state.pts[0]).toEqual([0.1, 0.1])
    expect(state.pts[state.pts.length - 1]).toEqual([0.1, 0.9])
    expect(state.pts.length).toBeGreaterThan(3)
  })

  it('does not duplicate a vertex when a run starts where the path already is', () => {
    let state = addVertex(beginDraw('region'), [0.5, 0.1])
    state = appendRun(
      state,
      [
        [0.5, 0.1],
        [0.9, 0.5],
      ],
      CTX,
    )
    expect(state.pts).toEqual([
      [0.5, 0.1],
      [0.9, 0.5],
    ])
  })

  it('ignores a repeated click on the point just placed', () => {
    let state = addVertex(beginDraw('region'), [0.5, 0.5])
    state = addVertex(state, [0.5, 0.5])
    expect(state.pts).toEqual([[0.5, 0.5]])
  })

  it('Backspace removes the last vertex, and never past empty', () => {
    let state = beginDraw('region')
    state = addVertex(state, [0.1, 0.1])
    state = addVertex(state, [0.9, 0.1])
    state = removeLastVertex(state)
    expect(state.pts).toEqual([[0.1, 0.1]])
    state = removeLastVertex(removeLastVertex(state))
    expect(state.pts).toEqual([])
    expect(state.status).toBe('drawing')
  })

  it('Esc cancels whatever is in flight', () => {
    const state = cancelDraw(addVertex(beginDraw('region'), [0.5, 0.5]))
    expect(state.status).toBe('cancelled')
    expect(state.pts).toEqual([])
  })

  it('refuses to close a region under three points', () => {
    let state = addVertex(beginDraw('region'), [0.1, 0.1])
    state = addVertex(state, [0.9, 0.1])
    expect(canCommit(state)).toBe(false)
    expect(closeRing(state).status).toBe('drawing') // no-op, not a bad ring
  })

  it('refuses to commit a path under two points', () => {
    const state = addVertex(beginDraw('path'), [0.1, 0.1])
    expect(canCommit(state)).toBe(false)
    expect(commitPath(state).status).toBe('drawing')
  })

  it('recognises a click on the first vertex as a close, within the radius', () => {
    let state = beginDraw('region')
    for (const pt of [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.9, 0.9],
    ] as Pt[])
      state = addVertex(state, pt)
    expect(isClosingClick(state, [0.105, 0.104], CTX)).toBe(true) // ~6px away
    expect(isClosingClick(state, [0.15, 0.1], CTX)).toBe(false) // 50px away
  })

  it('never treats a click as closing before there is a ring to close', () => {
    let state = addVertex(beginDraw('region'), [0.1, 0.1])
    expect(isClosingClick(state, [0.1, 0.1], CTX)).toBe(false)
    state = addVertex(state, [0.9, 0.1])
    expect(isClosingClick(state, [0.1, 0.1], CTX)).toBe(false)
  })

  it('never treats a path as closable — a road is not a ring', () => {
    let state = beginDraw('path')
    for (const pt of [
      [0.1, 0.1],
      [0.5, 0.5],
      [0.9, 0.9],
    ] as Pt[])
      state = addVertex(state, pt)
    expect(isClosingClick(state, [0.1, 0.1], CTX)).toBe(false)
  })

  it('separates a click from a freehand drag by the shared movement threshold', () => {
    // The same 3px threshold MapCanvas already uses for pin drags, so an
    // accidental 2px wobble while clicking is still a click.
    expect(isDragGesture(100, 100, 102, 100)).toBe(false)
    expect(isDragGesture(100, 100, 100, 102)).toBe(false)
    expect(isDragGesture(100, 100, 110, 100)).toBe(true)
  })

  it('is immutable — a transition never mutates the state handed to it', () => {
    const before = addVertex(beginDraw('region'), [0.1, 0.1])
    const snapshot = JSON.stringify(before)
    addVertex(before, [0.9, 0.9])
    removeLastVertex(before)
    cancelDraw(before)
    expect(JSON.stringify(before)).toBe(snapshot)
  })
})
