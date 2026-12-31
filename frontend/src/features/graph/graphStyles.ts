import type { CSSProperties } from 'react'

/** Treatment + simulation constants for the graph canvas. */
export const ZOOM_NEAR = 1.05 // portrait mode at/above; hysteresis band to ZOOM_FAR
export const ZOOM_FAR = 0.95 // dot mode at/below
export const NODE_RADIUS_MIN = 7
export const NODE_RADIUS_MAX = 22
export const LABELED_DOT_COUNT = 5 // highest-degree labels shown in dot mode

/** Edge-label treatment: legible on both themes via a token color plus a
 * paint-order halo (the ground color painted as a background stroke before
 * the fill), so the label reads over any edge/background it crosses. Applied
 * as inline style — `fill`/`paintOrder`/`stroke` are real CSS properties, and
 * inline style outranks the `.graph-edge` stylesheet class (which only sets
 * opacity/transition for the hover-dim treatment) without fighting it. */
export const edgeLabelStyle: CSSProperties = {
  fill: 'var(--color-ink-muted)',
  paintOrder: 'stroke',
  stroke: 'var(--color-ground)',
  strokeWidth: 3,
}

export function nodeRadius(degree: number, maxDegree: number): number {
  const t = Math.sqrt(degree) / Math.sqrt(Math.max(maxDegree, 1))
  return NODE_RADIUS_MIN + t * (NODE_RADIUS_MAX - NODE_RADIUS_MIN)
}

export const SIM = {
  linkDistance: 90,
  charge: -220,
  collidePad: 8,
  centerStrength: 0.04,
  warmAlpha: 0.3,
} as const

/** True when the browser both supports matchMedia AND the user hasn't
 * opted into reduced motion. False in tests, where no media query matches
 * (test/setup.ts) — camera glides apply instantly there instead of animating. */
export function motionSafe(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: no-preference)').matches
  )
}
