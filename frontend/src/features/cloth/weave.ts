import type { GraphOverviewOut } from '../../api/generated/types.gen'
import type { Mood } from '../moods/moods'
import {
  mix,
  palette,
  typeColor,
  UNKNOWN_COLOR,
  type Palette,
  type Rgb,
} from './palettes'
import { clamp, hash } from './stitch'

// A world's cloth, one color per stitch: a sky, a sun or planet, one thread for
// every entity, and hills. Threads cross where two entities are connected.
//
// Order and chance come from each entity's id, never from its place in a list,
// so that one save doesn't rearrange the whole cloth.

export interface Thread {
  id: string
  name: string
  color: string
}

export interface ClothWorld {
  threads: Thread[]
  links: [number, number][]
  count: number
}

export interface Picture {
  cols: number
  rows: number
  cw: number
  ch: number
  px: Uint8ClampedArray // red, green and blue of each stitch, row by row
  owner: Int16Array // index in threads, or -1
}

const MAX_LINKS = 48
// Beyond this many threads they get thinner, and beyond this many links an
// entity stops counting for more, so that a large world stays a picture.
const FULL_THREADS = 45
const FULL_DEGREE = 8
// Narrower than this there's no room beside a title.
const NARROW = 760
// A cloth woven less far than this keeps its threads higher, above its edge.
const FULL_SHARE = 0.72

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
const chance = (id: string, use: string) =>
  textSeed(`${use}:${id}`) / 4294967296

const byId = (a: string, b: string) =>
  textSeed(a) - textSeed(b) || a.localeCompare(b)

export function clothWorld(
  overview: GraphOverviewOut | undefined,
  types: { id: string; color: string }[],
  count: number,
  focus?: string,
): ClothWorld {
  if (!overview) return { threads: [], links: [], count }
  const colors = new Map(types.map((t) => [t.id, t.color]))
  const threads = overview.nodes.map((n) => ({
    id: n.id,
    name: n.name,
    color: colors.get(n.entity_type_id) ?? UNKNOWN_COLOR,
  }))
  const index = new Map(threads.map((t, i) => [t.id, i]))

  // Relationships and text links, each pair once, whichever way it points.
  const pairs = new Map<string, [string, string]>()
  for (const { source, target } of [...overview.edges, ...overview.mentions]) {
    if (source === target || !index.has(source) || !index.has(target)) continue
    const pair = [source, target].sort(byId) as [string, string]
    pairs.set(pair.join(' '), pair)
  }
  const touches = (pair: [string, string]) =>
    Number(focus !== undefined && pair.includes(focus))
  const links = [...pairs.values()]
    .sort(
      (a, b) => touches(b) - touches(a) || byId(a[0], b[0]) || byId(a[1], b[1]),
    )
    .slice(0, MAX_LINKS)
    .map(([a, b]): [number, number] => [index.get(a)!, index.get(b)!])
  return { threads, links, count }
}

/** How far down the cloth is woven: more with every entity, never quite full. */
export function wovenShare(count: number): number {
  return 0.94 - 0.8 * Math.exp(-count / 11)
}

const wholePixels = (size: number, dpr: number) =>
  Math.max(2, Math.round(size * dpr)) / dpr

export function stitchSize(
  width: number,
  dpr: number,
): { cw: number; ch: number } {
  const cw = Math.max(5, width / 400)
  return { cw: wholePixels(cw, dpr), ch: wholePixels(cw / 2, dpr) }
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

const smooth = (t: number) => {
  const x = clamp(t)
  return x * x * (3 - 2 * x)
}

/** Chance that changes gently along x. */
function noise(x: number, seed: number) {
  const i = Math.floor(x)
  const from = hash(i + seed * 991)
  return from + (hash(i + 1 + seed * 991) - from) * smooth(x - i)
}

// Tapestry shades by hatching: rows of one yarn reach into the next.
const hatch = (c: number, r: number) =>
  hash(r * 7 + 3) * 0.6 + hash((c >> 3) * 131 + r * 17) * 0.4

interface Scene {
  picture: Picture
  colors: Palette
  width: number
  height: number
  /** Set where a title stands on the cloth. */
  hillTop?: number
}

export function weave(o: {
  width: number
  height: number
  cw: number
  ch: number
  mood: Mood
  night: boolean
  world: ClothWorld
  focus?: string
  cover?: Uint8ClampedArray // red, green, blue, alpha of each stitch
  hillTop?: number
}): Picture {
  const { width, height, cw, ch, hillTop, cover } = o
  const picture = blankPicture(width, height, cw, ch)
  const scene = {
    picture,
    colors: palette(o.mood, o.night),
    width,
    height,
    hillTop,
  }
  const strands = sortStrands(o.world, scene.colors)

  if (cover) paintCover(picture, cover)
  else paintSky(scene)
  const raised = Math.min(1, wovenShare(o.world.count) / FULL_SHARE)
  paintThreads(scene, strands, raised, o.focus)
  if (cover) darkenBehindTitle(scene)
  else paintLand(scene, strands.list)
  return picture
}

function paintCover(picture: Picture, cover: Uint8ClampedArray) {
  for (let r = 0; r < picture.rows; r++)
    for (let c = 0; c < picture.cols; c++) {
      const i = (r * picture.cols + c) * 4
      setStitch(picture, c, r, [cover[i], cover[i + 1], cover[i + 2]])
    }
}

/** The sky, and whatever hangs in it. */
function paintSky({ picture, colors, width, height }: Scene) {
  const { cols, rows, cw, ch } = picture
  const { sky, sun, rim, orb } = colors
  const horizon = height * 0.62
  const narrow = width < NARROW
  const radius = narrow ? width * 0.17 : Math.min(width * 0.105, height * 0.19)
  const ox = width * (narrow ? 0.72 : 0.74)
  const oy =
    height * (orb === 'surface' ? 0.19 : orb === 'planet' ? 0.27 : 0.33)

  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = c * cw
      const y = r * ch
      const dx = x - ox
      const dy = y - oy
      const d = Math.hypot(dx, dy)

      let band = clamp(y / horizon) * (sky.length - 1)
      if (orb === 'surface') {
        // Shafts of light falling from the surface.
        const a = Math.atan2(dx, y + height * 0.35)
        const shaft = Math.max(
          0,
          Math.sin(a * 21) * 0.9 + Math.sin(a * 47) * 0.5,
        )
        band -= shaft * 1.1 * (1 - y / height)
      } else {
        band += (noise(x / 210 + y / 90, 5) - 0.5) * 1.3
      }
      let color = sky[clamp(Math.floor(band + hatch(c, r)), 0, sky.length - 1)]

      if (orb === 'sun' || orb === 'rose') {
        // A disc in rings, with rays around it. A rose's every other ray waves.
        const rays = orb === 'sun' ? 28 : 32
        const turn = (Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)
        const ray = Math.floor(turn * rays)
        const wave = orb === 'rose' && ray % 2 ? Math.sin(d / 7) * 0.09 : 0
        const across =
          Math.abs(((turn * rays + wave * rays * 0.12) % 1) - 0.5) * 2
        const length = radius * (ray % 2 ? 1.62 : 2.05)
        const taper = 0.72 * (1 - (d - radius) / (length - radius))
        if (d > radius * 1.12 && d < length && across < taper) color = sun[1]
        if (d < radius) color = sun[Math.floor((d / radius) * 7) % 2]
        if (d < radius * 0.98 && d > radius * 0.9) color = sun[1]
      } else if (orb === 'surface') {
        // The sun seen from under water, its rim rippling.
        const rippled = d + Math.sin(y / 5) * 5
        if (rippled < radius * 0.9) color = sun[rippled < radius * 0.6 ? 0 : 1]
      } else {
        // A planet, shaded on its far side, with a ring and stars.
        if (d < radius) {
          const side = Math.floor(
            (dy + dx * 0.35) / radius + 0.75 + hatch(c, r) * 0.6,
          )
          color = mix(
            sun[clamp(side, 0, 1)],
            sky[1],
            dx + dy > radius * 0.55 ? 0.35 : 0,
          )
        }
        const rx = dx * 0.94 + dy * 0.34
        const ry = -dx * 0.34 + dy * 0.94
        const ring = Math.hypot(rx, ry * 4.4) / radius
        const inRing =
          ring > 1.35 && ring < 1.86 && !(ring > 1.56 && ring < 1.62)
        if (inRing && (d > radius || ry > 0)) color = mix(sun[1], rim, 0.45)
        const star = hash(c * 7919 + r * 104729) > 0.9955
        if (star && d > radius * 1.05 && y < horizon * 0.86) color = rim
      }
      setStitch(picture, c, r, color)
    }
}

interface Strand {
  id: string
  owner: number // its index in the threads passed in
  color: Rgb
  degree: number
}

/** The threads in an order of their own, with the links renumbered to match. */
function sortStrands(world: ClothWorld, colors: Palette) {
  const list: Strand[] = world.threads
    .map((t, owner) => ({
      id: t.id,
      owner,
      color: typeColor(t.color, colors),
      degree: 0,
    }))
    .sort((a, b) => byId(a.id, b.id))
  const rank = new Map(list.map((s, i) => [s.owner, i]))
  const links = world.links
    .map(([a, b]): [number, number] => {
      const [x, y] = [rank.get(a)!, rank.get(b)!]
      return x < y ? [x, y] : [y, x]
    })
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  for (const link of links)
    for (const end of link)
      list[end].degree = Math.min(FULL_DEGREE, list[end].degree + 1)
  return { list, links }
}

/**
 * Gives each of `count` threads a lane, and returns where thread `e` runs at
 * `u` (0 to 1 across the cloth). A link makes two threads meet and swap lanes.
 */
function braid(count: number, links: [number, number][]) {
  // Connected threads start near each other, so that their crossings are short.
  let order = [...Array(count).keys()]
  for (let pass = 0; pass < 3; pass++) {
    const place: number[] = []
    order.forEach((e, i) => (place[e] = i))
    order = order
      .map((e) => {
        const near = links
          .filter((l) => l.includes(e))
          .map(([a, b]) => place[a === e ? b : a])
        const sum = near.reduce((total, p) => total + p, place[e])
        return { e, pull: sum / (near.length + 1) }
      })
      .sort((a, b) => a.pull - b.pull)
      .map(({ e }) => e)
  }
  const lane: number[] = []
  order.forEach((e, i) => (lane[e] = i))

  // Crossings are spread out: next comes the link whose threads have rested longest.
  const left = links.slice()
  const turns: [number, number][] = []
  const last: number[] = Array(count).fill(-99)
  while (left.length) {
    let best = 0
    let score = -Infinity
    left.forEach(([a, b], i) => {
      const rest = Math.min(turns.length - last[a], turns.length - last[b], 40)
      const s = rest - Math.abs(lane[a] - lane[b]) * 0.05
      if (s > score) [best, score] = [i, s]
    })
    const [link] = left.splice(best, 1)
    last[link[0]] = last[link[1]] = turns.length
    turns.push(link)
  }

  // Each thread's way as points [u, lane, resting].
  const ways = lane.map((l): [number, number, boolean][] => [[-1, l, true]])
  const reach = Math.min(0.075, 2.6 / (turns.length + 1)) // half the width of a crossing
  turns.forEach(([a, b], turn) => {
    const u = (turn + 0.7) / (turns.length + 0.4)
    const [la, lb] = [lane[a], lane[b]]
    for (const [e, from, to] of [
      [a, la, lb],
      [b, lb, la],
    ]) {
      const way = ways[e]
      const end = () => way[way.length - 1]
      while (way.length > 1 && end()[2] && end()[0] > u - reach) way.pop()
      if (end()[0] < u - reach) way.push([u - reach, from, true])
      way.push([u, (la + lb) / 2, false], [u + reach, to, true])
    }
    ;[lane[a], lane[b]] = [lb, la]
  })

  return (e: number, u: number) => {
    const way = ways[e]
    let i = way.length - 1
    while (i > 0 && way[i][0] > u) i--
    if (i === way.length - 1) return way[i][1]
    const [from, to] = [way[i], way[i + 1]]
    return (
      from[1] + (to[1] - from[1]) * smooth((u - from[0]) / (to[0] - from[0]))
    )
  }
}

function paintThreads(
  { picture, width, height, hillTop }: Scene,
  { list, links }: ReturnType<typeof sortStrands>,
  raised: number, // 1, or less to draw every thread higher up
  focus?: string,
) {
  const { cols, rows, cw, ch, px, owner } = picture
  const n = list.length
  const lane = braid(n, links)
  // Narrow cloths show the middle of a wider one, to keep crossings gentle.
  const virtual = Math.max(width, 1180)
  const shift = (virtual - width) * 0.55
  const spread = Math.min(1, 0.22 + n / 34)
  const thinner = Math.min(1, FULL_THREADS / n)

  const threads = list
    .map((s, e) => ({
      ...s,
      e,
      focused: s.id === focus,
      thick:
        (3.4 + Math.min(7, s.degree * 1.15)) *
        thinner *
        (s.id === focus ? 1.35 : 1),
      phase: chance(s.id, 'wobble') * Math.PI * 2,
      layer: chance(s.id, 'over'),
      y: 0,
    }))
    // Later ones lie on top, the focused one above all.
    .sort((a, b) => Number(a.focused) - Number(b.focused) || a.layer - b.layer)
  const someFocused = threads.some((t) => t.focused)

  for (let c = 0; c < cols; c++) {
    const u = (c * cw + shift) / virtual
    // Behind a title the threads run higher and closer together.
    const lift = hillTop === undefined ? 0 : 1 - smooth((c / cols - 0.3) / 0.42)
    const open = 0.36 - 0.12 * Math.sin(u * 4.1 + 0.5) + 0.03 * Math.sin(u * 11)
    const lifted = 0.21 - 0.05 * Math.sin(u * 7)
    const middle = height * (open * (1 - lift) + lifted * lift)
    const half =
      height *
      (0.1 + 0.1 * Math.sin(u * 3.3 + 0.9) ** 2 - 0.035 * lift) *
      spread

    for (const t of threads) {
      const side = n === 1 ? 0 : (lane(t.e, u) / (n - 1)) * 2 - 1
      const y = (middle + side * half + Math.sin(u * 9 + t.phase) * 3) * raised
      // A steep thread would look thin; give it more rows.
      const slope = c ? (y - t.y) / cw : 0
      t.y = y
      const thick = Math.min(26, t.thick * Math.sqrt(1 + slope * slope)) / ch
      const top = Math.round(y / ch - thick / 2)
      const end = Math.max(top + 1, Math.round(y / ch + thick / 2))
      const fade = someFocused && !t.focused ? 0.72 : 1
      for (let r = Math.max(0, top); r < Math.min(rows, end); r++) {
        const twist = (c + r * 2) % 7 < 2 ? 1.2 : 1
        const under = r === end - 1 && end - top > 1 ? 0.22 : 0
        owner[r * cols + c] = t.owner
        setStitch(picture, c, r, t.color, (twist - under) * fade)
      }
      // It darkens what lies just below.
      if (end >= 0 && end < rows) {
        const i = (end * cols + c) * 3
        for (let k = 0; k < 3; k++) px[i + k] *= 0.62
      }
    }
  }
}

/** Behind a title, cover art gives way to dark yarn. */
function darkenBehindTitle({ picture, colors, width, height, hillTop }: Scene) {
  if (hillTop === undefined) return
  const { cols, rows, px, owner } = picture
  const narrow = width < NARROW
  const from = narrow ? hillTop / height - 0.16 : 0.22
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const u = narrow ? 0 : c / cols
      const k = clamp((r / rows - from) / 0.14) * clamp((0.66 - u) / 0.2)
      if (k <= 0) continue
      const i = (r * cols + c) * 3
      const was: Rgb = [px[i], px[i + 1], px[i + 2]]
      const covered = hatch(c, r) < k
      setStitch(
        picture,
        c,
        r,
        mix(was, colors.land[4], covered ? 0.93 : 0.4 * k),
      )
      if (covered) owner[r * cols + c] = -1
    }
}

const RIDGES: Record<
  Palette['ridge'],
  {
    /** How much of the big hill there is at `u`: 1 on the left, 0 on the right. */
    slope: (u: number) => number
    /** How far one entity raises the ground, `d` being how far off it is, in widths. */
    rise: (d: number) => number
    /** How far the ridge line of `layer` dips below (or climbs above) level at x. */
    dip: (x: number, layer: number) => number
  }
> = {
  jag: {
    slope: (u) =>
      0.62 * smooth((0.68 - u) / 0.17) + 0.38 * smooth((0.9 - u) / 0.2),
    rise: (d) => Math.max(0, 1 - d) * 1.5,
    dip: (x, l) => -(noise(x / 34, l) + noise(x / 11, l + 9) * 0.5) * 20,
  },
  wave: {
    slope: (u) =>
      smooth((0.82 - u) / 0.38) +
      0.035 *
        Math.sin(u * 34) *
        smooth((u - 0.4) / 0.1) *
        smooth((0.86 - u) / 0.1),
    rise: (d) => Math.exp(-d * d * 1.6) * 0.8,
    dip: (x, l) => Math.sin(x / (46 + l * 14) + l * 2) * (5 + l * 1.5),
  },
  dune: {
    slope: (u) =>
      0.8 * smooth((0.78 - u) / 0.3) ** 1.5 + 0.2 * smooth((1.05 - u) / 0.35),
    rise: (d) => Math.exp(-d * d * 2.2),
    dip: (x, l) => Math.sin(x / 190 + l * 1.7) * 13,
  },
  hill: {
    slope: (u) =>
      0.5 * smooth((0.64 - u) / 0.14) +
      0.28 * smooth((0.8 - u) / 0.13) +
      0.22 * smooth((0.98 - u) / 0.15),
    rise: (d) => Math.exp(-d * d * 2.2),
    dip: (x, l) => -noise(x / 60, l) * 14,
  },
}

// Where the five ridges start, far to near, as shares of the height.
const RIDGE_LINES = [0.6, 0.645, 0.7, 0.76, 0.83]
const FRONT = RIDGE_LINES.length - 1

/** Land, far to near. Each entity raises the ground a little somewhere. */
function paintLand(
  { picture, colors, width, height, hillTop }: Scene,
  strands: Strand[],
) {
  const { cols, rows, cw, ch, owner } = picture
  const { land, rim, ridge } = colors
  const { slope, rise, dip } = RIDGES[ridge]
  const narrow = width < NARROW
  const virtual = Math.max(width, 1180)
  const shift = (virtual - width) * 0.55

  RIDGE_LINES.forEach((line, l) => {
    // With a title on it, the front ridge is one big hill.
    const bigHill = hillTop !== undefined && l === FRONT
    const bumps = strands
      .filter(
        (s) => Math.floor(chance(s.id, 'layer') * RIDGE_LINES.length) === l,
      )
      .map((s) => ({
        at: chance(s.id, 'hill') * virtual,
        wide: 70 + s.degree * 16 + 40 * chance(s.id, 'width'),
        tall: (14 + s.degree * 8) * (l > 2 ? 0.45 : 1) * (bigHill ? 0.4 : 1),
      }))

    for (let c = 0; c < cols; c++) {
      const x = c * cw + shift
      const u = c / cols
      const nearer =
        l > 2
          ? 0.13 * smooth(u * 1.35 - 0.2) -
            0.075 * (l - 2) * (1 - smooth(u * 1.7))
          : 0
      let y = height * (line + nearer)
      if (bigHill) {
        // Its crest stays far enough above hillTop that no dip below reaches it.
        const crest = narrow
          ? hillTop - 30
          : Math.min(height * 0.285, hillTop - height * 0.035 - 22) +
            height * 0.035 * Math.cos(u * 8 + 0.6)
        const share = narrow ? 1 : slope(u)
        y = y * (1 - share) + crest * share
      }
      for (const b of bumps) y -= rise(Math.abs(x - b.at) / b.wide) * b.tall
      y += dip(x, l)

      const top = Math.round(y / ch)
      for (let r = Math.max(0, top); r < rows; r++) {
        const deep = (r - top) * ch
        const next = land[Math.min(FRONT, l + 1)]
        let color =
          hatch(c, r) < clamp(deep / (height * 0.17)) * 0.75 ? next : land[l]
        if (bigHill && !narrow) {
          // Faces turned to the light, and shade below.
          const face =
            noise((x - deep * 0.55) / 95, 31) +
            noise((x - deep * 0.3) / 37, 32) * 0.45
          const near =
            smooth((u - 0.12) / 0.4) * (1 - clamp(deep / (height * 0.62)))
          color =
            hatch(c, r) < (face - 0.62) * 2.2 * (0.25 + near)
              ? land[3]
              : land[4]
          // The lightest faces would leave the title too faint.
          if (u > 0.62 && hatch(c, r) < (face - 0.8) * 3 * near) color = land[2]
        }
        if (deep < ch * (l < 3 ? 2 : 1))
          color = mix(land[l], rim, 0.8 - l * 0.12)
        else if (
          ridge === 'wave' &&
          deep < 26 &&
          hash((c >> 2) * 17 + r * 5 + l) > 0.82
        )
          color = mix(land[l], rim, 0.35)
        else if (
          ridge === 'hill' &&
          l < FRONT &&
          (c + r) % 9 === 0 &&
          deep < 50
        )
          color = mix(land[l], next, 0.9)
        setStitch(picture, c, r, color)
        owner[r * cols + c] = -1
      }
    }
  })
}
