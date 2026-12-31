import {
  byId,
  chance,
  hatch,
  NARROW,
  reachPast,
  setStitch,
  smooth,
  type Scene,
} from './loom'
import { mix, typeColor, type Palette, type Rgb } from './palettes'
import { clamp } from './stitch'
import type { ClothWorld } from './weave'

// One thread for every entity. Threads cross where two entities are connected.

// Beyond this many threads they get thinner, and beyond this many links an
// entity stops counting for more, so that a large world stays a picture.
const FULL_THREADS = 45
const FULL_DEGREE = 8

export interface Strand {
  id: string
  owner: number // its index in the threads passed in
  color: Rgb
  degree: number
}

/** The threads in an order of their own, with the links renumbered to match. */
export function sortStrands(world: ClothWorld, colors: Palette) {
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

export function paintThreads(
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
export function darkenBehindTitle(scene: Scene) {
  const { picture, colors, width, height, hillTop } = scene
  if (hillTop === undefined) return
  const { cols, rows, px, owner } = picture
  const narrow = width < NARROW
  // Solid from just above the title down, and as far right as it reaches.
  const from = hillTop / height - 0.16
  const further = reachPast(0.46, scene)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const u = narrow ? 0 : c / cols - further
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
