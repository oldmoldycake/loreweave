/** Treatment + simulation constants for the graph canvas. */
export const ZOOM_NEAR = 1.05 // portrait mode at/above; hysteresis band to ZOOM_FAR
export const ZOOM_FAR = 0.95 // dot mode at/below
export const NODE_RADIUS_MIN = 7
export const NODE_RADIUS_MAX = 22
export const LABELED_DOT_COUNT = 5 // highest-degree labels shown in dot mode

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
