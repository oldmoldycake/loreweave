import type { Palette, Rgb } from './palettes'
import { clamp, hash } from './stitch'
import type { Picture } from './weave'

// What the painters of the cloth share: the picture they paint on, and chance.

// Narrower than this there's no room beside a title.
export const NARROW = 760

export interface Scene {
  picture: Picture
  colors: Palette
  width: number
  height: number
  /** Set where a title stands on the cloth. */
  hillTop?: number
  hillRight?: number
}

/**
 * How far past `u` (0 to 1 across the cloth) a title reaches: what has to move
 * right with it, from where it would be under a short one.
 */
export function reachPast(u: number, { picture, hillRight }: Scene): number {
  if (hillRight === undefined) return 0
  return Math.max(0, hillRight / (picture.cols * picture.cw) - u)
}

export function gridSize(
  width: number,
  height: number,
  cw: number,
  ch: number,
) {
  return { cols: Math.ceil(width / cw) + 1, rows: Math.ceil(height / ch) + 1 }
}

/** A picture with nothing woven yet. */
export function blankPicture(
  width: number,
  height: number,
  cw: number,
  ch: number,
): Picture {
  const { cols, rows } = gridSize(width, height, cw, ch)
  return {
    cols,
    rows,
    cw,
    ch,
    px: new Uint8ClampedArray(cols * rows * 3),
    owner: new Int16Array(cols * rows).fill(-1),
  }
}

/** 32 bits from text, well mixed even for ids that differ in one letter. */
export function textSeed(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/** A number from 0 up to 1 that belongs to one id, one for each use. */
export const chance = (id: string, use: string) =>
  textSeed(`${use}:${id}`) / 4294967296

export const byId = (a: string, b: string) =>
  textSeed(a) - textSeed(b) || a.localeCompare(b)

/** Colors one stitch, `light` times as bright. Off the cloth it does nothing. */
export function setStitch(
  { px, cols, rows }: Picture,
  c: number,
  r: number,
  color: Rgb,
  light = 1,
) {
  if (c < 0 || r < 0 || c >= cols || r >= rows) return
  const i = (r * cols + c) * 3
  px[i] = color[0] * light
  px[i + 1] = color[1] * light
  px[i + 2] = color[2] * light
}

export const smooth = (t: number) => {
  const x = clamp(t)
  return x * x * (3 - 2 * x)
}

/** Chance that changes gently along x. */
export function noise(x: number, seed: number) {
  const i = Math.floor(x)
  const from = hash(i + seed * 991)
  return from + (hash(i + 1 + seed * 991) - from) * smooth(x - i)
}

// Tapestry shades by hatching: rows of one yarn reach into the next.
export const hatch = (c: number, r: number) =>
  hash(r * 7 + 3) * 0.6 + hash((c >> 3) * 131 + r * 17) * 0.4
