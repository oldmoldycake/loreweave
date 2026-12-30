import type { GraphOverviewOut } from '../../api/generated/types.gen'
import type { Mood } from '../moods/moods'
import { paintLand } from './land'
import { byId } from './loom'
import { palette, UNKNOWN_COLOR } from './palettes'
import { paintCover, paintSky } from './sky'
import { darkenBehindTitle, paintThreads, sortStrands } from './threads'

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
// A cloth woven less far than this keeps its threads higher, above its edge.
const FULL_SHARE = 0.72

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
