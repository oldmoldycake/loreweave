import type { Mood } from '../moods/moods'
import { blankPicture, setStitch, textSeed } from './loom'
import { mix, palette, typeColor, type Rgb } from './palettes'
import { clamp, hash } from './stitch'
import type { Picture } from './weave'

// A woven picture for an entity without a portrait: a motif for its type, on
// stripes and mottling of its own.

/**
 * What a motif has at a point, x and y running from -1 to 1 across the middle
 * of the emblem: 0 nothing, 1 or 2 one of its two yarns.
 */
type Motif = (x: number, y: number, variant: number) => 0 | 1 | 2

const person: Motif = (x, y, variant) => {
  const head = Math.hypot(x, (y + 0.24) * 0.9)
  const body = Math.hypot(x / 0.74, (y - 0.86) / 0.76) < 1 && y < 0.86
  if (head < 0.25) return 2
  // A hood, a halo, long hair or a crown.
  if (variant === 0 && Math.hypot(x, (y + 0.24) * 0.86) < 0.42 && y < 0.24)
    return 1
  if (variant === 1 && head > 0.42 && head < 0.52 && !body) return 1
  if (
    variant === 2 &&
    Math.abs(x) < 0.4 &&
    Math.abs(x) > 0.2 &&
    y > -0.42 &&
    y < 0.3
  )
    return 1
  const points = Math.abs(((x + 1.095) % 0.24) - 0.12) * 1.7
  if (variant === 3 && y < -0.42 && y > -0.74 + points && Math.abs(x) < 0.33)
    return 2
  if (!body) return 0
  if (variant === 1 && Math.abs(x) < 0.09) return 2
  if (variant === 2 && Math.abs(y - 0.42 - Math.abs(x) * 0.5) < 0.06) return 2
  return 1
}

// A keep with a pointed roof between two towers.
const place: Motif = (x, y) => {
  const off = Math.abs(x)
  if (off < 0.2 && y > -0.42 && y < 0.6) return 1
  const roof = off < 0.32 + (y + 0.75) * 0.2 && off < (y + 0.75) * 1.05
  if (roof && y > -0.72 && y < -0.42) return 2
  return Math.abs(off - 0.5) < 0.17 && y > -0.05 && y < 0.6 ? 2 : 0
}

// A star of five to twelve points, some in a ring.
const event: Motif = (x, y, variant) => {
  const angle = Math.atan2(y, x) + variant * 0.4
  const d = Math.hypot(x, y)
  const points = [4, 6, 3, 5][variant] / (variant === 3 ? 2 : 1)
  if (variant % 2 && d > 0.8 && d < 0.88) return 1
  if (d < 0.2 + variant * 0.03) return 2
  return d <
    0.36 + (variant % 2 ? 0.34 : 0.46) * Math.abs(Math.cos(angle * points)) ** 3
    ? 1
    : 0
}

// A banner's shield with a chevron.
const organization: Motif = (x, y) => {
  const shoulders = 0.55 * Math.sqrt(clamp(1 - (y + 0.1) * Math.max(0, y)))
  const tip = y > 0.1 ? 1 - (y - 0.1) ** 2 * 1.7 : 1
  if (Math.abs(x) >= shoulders * tip || y <= -0.62 || y >= 0.78) return 0
  return Math.abs(y + 0.25 - Math.abs(x) * 0.8) < 0.13 ? 2 : 1
}

// A spiral.
const magicSystem: Motif = (x, y) => {
  const d = Math.hypot(x, y)
  if (d >= 0.78 || Math.sin(d * 13 - Math.atan2(y, x) * 2) <= 0.1) return 0
  return d < 0.35 ? 2 : 1
}

// A cut stone in its setting.
const item: Motif = (x, y) => {
  const d = Math.abs(x) * 1.25 + Math.abs(y)
  if (d < 0.3) return 2
  return d >= 0.42 && d < 0.8 ? 1 : 0
}

// A banded serpent.
const creature: Motif = (x, y) => {
  const spine = Math.sin(y * 6.2) * 0.34
  const thick = 0.2 - Math.max(0, y) * 0.12
  if (y <= -0.78 || y >= 0.78 || Math.abs(x - spine) >= thick) return 0
  return Math.abs((y * 9) % 1) < 0.35 ? 2 : 1
}

// Waving bands, as on a folk weave.
const culture: Motif = (x, y) => {
  const band = (y + Math.sin(x * 6) * 0.11) * 4.2
  if (Math.abs(x) >= 0.76 || Math.abs(y) >= 0.7 || ((band % 1) + 1) % 1 >= 0.52)
    return 0
  return Math.floor(band) % 2 ? 2 : 1
}

const BUILT_IN: Record<string, Motif> = {
  person,
  place,
  event,
  organization,
  magic_system: magicSystem,
  item,
  creature,
  culture,
}
// The ones abstract enough to stand for a type people made themselves.
const BORROWED = [event, item, magicSystem, culture]

export function weaveEmblem(o: {
  width: number
  height: number
  cw: number
  ch: number
  mood: Mood
  night: boolean
  id: string
  typeKey: string
  typeId: string
  color: string
}): Picture {
  const { width, height, cw, ch } = o
  const picture = blankPicture(width, height, cw, ch)
  const colors = palette(o.mood, o.night)
  const own = typeColor(o.color, colors)
  const dark = colors.land[4]
  const back: Rgb[] = [mix(own, dark, 0.68), mix(own, dark, 0.55)]
  const front: Rgb[] = [
    mix(own, colors.rim, 0.12),
    mix(own, colors.sun[0], 0.72),
  ]

  const motif = Object.hasOwn(BUILT_IN, o.typeKey)
    ? BUILT_IN[o.typeKey]
    : BORROWED[textSeed(o.typeId) % BORROWED.length]
  // Separate bits of one number, so the choices don't follow from each other.
  const seed = textSeed(o.id)
  const variant = seed % 4
  const stripes = 2 + ((seed >>> 2) % 4)
  const lean = (seed >>> 4) % 2 ? 1 : -1
  const mottle = (seed >>> 5) % 100_000
  const size = Math.min(width, height) * 0.46

  for (let r = 0; r < picture.rows; r++)
    for (let c = 0; c < picture.cols; c++) {
      const x = (c * cw - width / 2) / size
      const y = (r * ch - height / 2) / size
      const glow = clamp(1.25 - Math.hypot(x, y))
      const stripe = Math.floor((x * lean + y) * stripes + 50) & 1
      const fleck = hash(mottle + r * 7 + (c >> 2) * 31) - 0.5
      let color = mix(back[stripe], own, glow * 0.24 + fleck * 0.14)
      const yarn = motif(x * 1.05, y * 1.05, variant)
      if (yarn) color = front[yarn - 1]
      // Large enough emblems get a braided border.
      const fromEdge = Math.min(r * ch, height - r * ch, c * cw, width - c * cw)
      if (fromEdge < 7 && width > 90)
        color = Math.floor((c * cw + r * ch) / 8) % 2 ? own : back[0]
      setStitch(picture, c, r, color)
    }
  return picture
}
