/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { GraphOverviewOut } from '../../api/generated/types.gen'
import { MOODS, type Mood } from '../moods/moods'
import { mix, palette, parseHex, type Rgb } from './palettes'
import { frontEdge, stitch } from './stitch'
import {
  clothWorld,
  gridSize,
  stitchSize,
  weave,
  wovenShare,
  type ClothWorld,
  type Picture,
} from './weave'

const world = (n: number, links: [number, number][] = []): ClothWorld => ({
  threads: Array.from({ length: n }, (_, i) => ({
    id: `e${i}`,
    name: `E${i}`,
    color: '#10b981',
  })),
  links,
  count: n,
})
const size = {
  width: 1440,
  height: 900,
  ...stitchSize(1440, 1),
  mood: 'ember',
  night: true,
} as const

/** The color of one stitch, as `r,g,b`. */
const at = (p: Picture, c: number, r: number) => {
  const i = (r * p.cols + c) * 3
  return p.px.slice(i, i + 3).join()
}
const asStitch = (color: Rgb) => new Uint8ClampedArray(color).join()

/** The share of columns in which any thread still shows. */
const shown = ({ owner, cols, rows }: Picture) => {
  const seen = Array.from({ length: cols }, (_, c) =>
    Array.from({ length: rows }, (_, r) => owner[r * cols + c]).some(
      (o) => o >= 0,
    ),
  )
  return seen.filter(Boolean).length / cols
}

describe('weave', () => {
  it('looks the same however the server orders the entities', () => {
    const a = world(12, [
      [0, 5],
      [3, 7],
    ])
    const order = [7, 2, 0, 11, 5, 9, 1, 3, 10, 4, 8, 6]
    const b = {
      ...a,
      threads: order.map((i) => a.threads[i]),
      links: a.links
        .map(
          ([x, y]) => [order.indexOf(y), order.indexOf(x)] as [number, number],
        )
        .reverse(),
    }
    expect(weave({ ...size, world: b }).px).toEqual(
      weave({ ...size, world: a }).px,
    )
  })

  it('names the owner of a stitch by its place in the threads passed in', () => {
    const a = world(6, [[0, 5]])
    const b = {
      ...a,
      threads: [...a.threads].reverse(),
      links: [[5, 0]] as [number, number][],
    }
    const first = weave({ ...size, world: a })
    const second = weave({ ...size, world: b })
    const ids = (p: Picture, w: ClothWorld) =>
      [...p.owner].map((o) => w.threads[o]?.id)
    expect(ids(second, b)).toEqual(ids(first, a))
    expect(new Set(ids(first, a)).size).toBe(7) // six threads and the bare stitches
  })

  it('leaves the hills of the others where they were when one entity is added', () => {
    const before = weave({ ...size, world: world(20) })
    const after = weave({ ...size, world: world(21) })
    let bare = 0
    let same = 0
    for (let r = 0; r < before.rows; r++)
      for (let c = 0; c < before.cols; c++) {
        const i = r * before.cols + c
        if (before.owner[i] >= 0 || after.owner[i] >= 0) continue
        bare++
        if (at(before, c, r) === at(after, c, r)) same++
      }
    expect(same / bare).toBeGreaterThan(0.9)
  })

  it('still shows the threads of a world with a hundred entities around one hub', () => {
    const hub = world(
      100,
      Array.from({ length: 48 }, (_, i) => [0, i + 1]),
    )
    expect(shown(weave({ ...size, world: hub, hillTop: 300 }))).toBeGreaterThan(
      0.8,
    )
  })

  it.each([1, 3, 9, 15])(
    'shows the threads of a young world of %i above its edge',
    (count) => {
      for (const [width, height] of [
        [1440, 900],
        [390, 800],
      ]) {
        const young = stitchSize(width, 1)
        const { owner, cols } = weave({
          ...size,
          ...young,
          width,
          height,
          world: world(count),
        })
        const edge = frontEdge(
          cols,
          Math.round((height * wovenShare(count)) / young.ch),
        )
        const bare = Array.from({ length: cols }, (_, c) => c).filter(
          (c) =>
            !Array.from(
              { length: edge[c] },
              (_, r) => owner[r * cols + c],
            ).some((o) => o >= 0),
        )
        expect(bare, `columns without a thread at ${width} px`).toEqual([])
      }
    },
  )

  it('keeps the threads above an edge that a title pushes up', () => {
    // Nine entities would be woven to 59% of the height; the title is at 40%.
    for (const [width, height] of [
      [1440, 900],
      [390, 800],
    ]) {
      const young = stitchSize(width, 1)
      const bottom = height * 0.4 - 26
      const { owner, cols } = weave({
        ...size,
        ...young,
        width,
        height,
        world: world(9),
        bottom,
      })
      const edge = frontEdge(cols, Math.floor(bottom / young.ch))
      for (let thread = 0; thread < 9; thread++) {
        const hidden = Array.from({ length: cols }, (_, c) => c).filter(
          (c) =>
            !Array.from(
              { length: edge[c] },
              (_, r) => owner[r * cols + c],
            ).includes(thread),
        )
        expect(hidden, `columns without thread ${thread} at ${width} px`).toEqual(
          [],
        )
      }
    }
  })

  it('moves the other threads only a little when one entity joins with a link', () => {
    const links = Array.from({ length: 24 }, (_, i): [number, number] => [
      i % 7,
      i + 4,
    ])
    const before = world(28, links)
    const after = world(29, [...links, [2, 28]])
    /** The middle row of each thread in each column where it shows. */
    const ways = (w: ClothWorld) => {
      const { owner, cols, rows, ch } = weave({ ...size, world: w })
      const found = new Map<string, number[]>()
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const o = owner[r * cols + c]
          if (o < 0) continue
          const key = `${w.threads[o].id} ${c}`
          found.set(key, [...(found.get(key) ?? []), r * ch])
        }
      return new Map(
        [...found].map(([key, ys]) => [
          key,
          ys.reduce((a, b) => a + b) / ys.length,
        ]),
      )
    }
    const [was, is] = [ways(before), ways(after)]
    const moved = [...was]
      .filter(([key]) => is.has(key))
      .map(([key, y]) => Math.abs(y - is.get(key)!))
    expect(moved.length).toBeGreaterThan(was.size * 0.8)
    expect(moved.reduce((a, b) => a + b) / moved.length).toBeLessThan(30)
  })

  it('weaves a world without entities', () => {
    const empty = weave({ ...size, world: world(0), hillTop: 300 })
    expect(empty.owner.every((o) => o === -1)).toBe(true)
  })

  it('takes any color a type may have, and a broken one', () => {
    const odd = world(3)
    odd.threads[0].color = '#FFF'
    odd.threads[1].color = 'rebeccapurple'
    odd.threads[2].color = ''
    const picture = weave({ ...size, world: odd })
    expect(picture.owner.some((o) => o === 1)).toBe(true)
  })

  describe.each(MOODS.map((m) => m.key))(
    'under a title in %s',
    (mood: Mood) => {
      const colors = palette(mood, true)
      const crest = asStitch(mix(colors.land[4], colors.rim, 0.32))

      it.each([
        { width: 1440, height: 900, hillTop: 300 },
        { width: 1440, height: 900, hillTop: 180 },
        { width: 900, height: 600, hillTop: 420 },
        { width: 390, height: 800, hillTop: 520 },
      ])(
        'keeps the hill above $hillTop at $width px',
        ({ width, height, hillTop }) => {
          const picture = weave({
            width,
            height,
            ...stitchSize(width, 1),
            mood,
            night: true,
            world: world(28),
            hillTop,
          })
          // The hill has to reach there everywhere below 760 px, on the left above.
          const reach =
            width < 760 ? picture.cols : Math.floor(picture.cols * 0.4)
          for (let c = 0; c < reach; c++) {
            const top = Array.from({ length: picture.rows }, (_, r) => r).find(
              (r) => at(picture, c, r) === crest,
            )
            expect(top, `column ${c}`).toBeDefined()
            expect(top! * picture.ch, `column ${c}`).toBeLessThanOrEqual(
              hillTop,
            )
          }
        },
      )
    },
  )

  describe.each(MOODS.map((m) => m.key))(
    'behind a long title in %s',
    (mood: Mood) => {
      const cases = [
        { width: 1440, height: 900, hillTop: 200 },
        { width: 1440, height: 900, hillTop: 280 },
        { width: 1024, height: 700, hillTop: 217 },
      ].flatMap((c) =>
        [0.3, 0.57, 0.75].flatMap((right) =>
          [true, false].map((night) => ({
            ...c,
            night,
            right,
            hillRight: c.width * right,
          })),
        ),
      )

      /** The stitches a title would stand on, as colors. */
      const behind = (
        picture: Picture,
        { hillTop, hillRight }: { hillTop: number; hillRight: number },
      ) => {
        const found: Rgb[] = []
        for (let r = Math.floor(hillTop / picture.ch); r < picture.rows; r++)
          for (let c = 0; c * picture.cw < hillRight; c++)
            found.push(at(picture, c, r).split(',').map(Number) as Rgb)
        return found
      }
      const luminance = (color: Rgb) => {
        const [r, g, b] = color.map((v) => {
          const x = Math.min(255, v) / 255
          return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      /** Colors the title would be too faint on, on the lightest of a stitch. */
      const faint = (colors: Rgb[], hero: Rgb) =>
        colors.filter(
          (color) =>
            (luminance(hero) + 0.05) /
              (luminance(color.map((v) => v * 1.2) as Rgb) + 0.05) <
            4.5,
        ).length

      it.each(cases)(
        'is nothing but dark hill: $width px, top $hillTop, right $right, night $night',
        (c) => {
          const picture = weave({
            ...c,
            ...stitchSize(c.width, 1),
            mood,
            world: world(28),
          })
          const { land, hero } = palette(mood, c.night)
          const dark = [asStitch(land[3]), asStitch(land[4])]
          const colors = behind(picture, c)
          expect(colors.filter((x) => !dark.includes(x.join()))).toEqual([])
          expect(faint(colors, hero)).toBe(0)
        },
      )

      it.each(cases)(
        'is dark yarn over a white cover: $width px, top $hillTop, right $right, night $night',
        (c) => {
          const stitches = stitchSize(c.width, 1)
          const { cols, rows } = gridSize(
            c.width,
            c.height,
            stitches.cw,
            stitches.ch,
          )
          const picture = weave({
            ...c,
            ...stitches,
            mood,
            world: world(28),
            cover: new Uint8ClampedArray(cols * rows * 4).fill(255),
          })
          expect(faint(behind(picture, c), palette(mood, c.night).hero)).toBe(0)
        },
      )
    },
  )

  it('is unchanged by a title that ends before the hill does', () => {
    for (const mood of MOODS.map((m) => m.key)) {
      const o = { ...size, mood, world: world(28), hillTop: 300 }
      expect(weave({ ...o, hillRight: 1440 * 0.3 }).px).toEqual(weave(o).px)
      const { cols, rows } = gridSize(1440, 900, size.cw, size.ch)
      const cover = new Uint8ClampedArray(cols * rows * 4).fill(255)
      expect(weave({ ...o, cover, hillRight: 1440 * 0.3 }).px).toEqual(
        weave({ ...o, cover }).px,
      )
    }
  })

  it('puts dark yarn behind a title over cover art', () => {
    const { cols, rows } = gridSize(1440, 900, size.cw, size.ch)
    const cover = new Uint8ClampedArray(cols * rows * 4).fill(255)
    const bare = weave({ ...size, world: world(0), cover })
    const titled = weave({ ...size, world: world(0), cover, hillTop: 300 })
    const row = Math.round(600 / size.ch)
    expect(at(bare, 10, 10)).toBe('255,255,255')
    expect(at(bare, 10, row)).toBe('255,255,255')
    expect(at(titled, 10, 10)).toBe('255,255,255')
    expect(at(titled, 10, row)).not.toBe('255,255,255')
    expect(at(titled, cols - 2, row)).toBe('255,255,255')
  })
})

describe('the size of the cloth', () => {
  it('grows with the world', () => {
    expect(wovenShare(0)).toBeCloseTo(0.14)
    expect(wovenShare(28)).toBeCloseTo(0.877, 2)
    expect(wovenShare(5000)).toBeLessThanOrEqual(0.94)
  })

  it('never needs more than about 400 stitches across', () =>
    expect(3840 / stitchSize(3840, 1).cw).toBeLessThanOrEqual(401))

  it('makes stitches of whole device pixels', () => {
    for (const dpr of [1, 1.25, 1.5, 2]) {
      const { cw, ch } = stitchSize(1440, dpr)
      expect(cw * dpr).toBeCloseTo(Math.round(cw * dpr))
      expect(ch * dpr).toBeCloseTo(Math.round(ch * dpr))
    }
  })

  it('has one stitch more than fits, so no edge stays bare', () =>
    expect(gridSize(1440, 900, 5, 3)).toEqual({ cols: 289, rows: 301 }))

  it('ends in steps, never below the row asked for', () => {
    const edge = frontEdge(289, 200)
    expect(edge).toHaveLength(289)
    expect(Math.max(...edge)).toBeLessThanOrEqual(200)
    expect(Math.min(...edge)).toBeGreaterThanOrEqual(188)
    expect(new Set(edge).size).toBeGreaterThan(1)
  })
})

describe('stitch', () => {
  /** A context that keeps the one image put on it. */
  const context = (width: number, height: number) => {
    const put: {
      data: Uint8ClampedArray
      x: number
      y: number
      width: number
    }[] = []
    const ctx = {
      canvas: { width, height },
      createImageData: (w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
        width: w,
        height: h,
      }),
      putImageData: (image: ImageData, x: number, y: number) =>
        put.push({ data: image.data, x, y, width: image.width }),
    }
    return { ctx: ctx as unknown as CanvasRenderingContext2D, put }
  }
  const picture = weave({
    ...size,
    width: 100,
    height: 60,
    cw: 5,
    ch: 3,
    world: world(2),
  })
  const ground: Rgb = [1, 2, 3]

  it('paints bare ground and hanging threads below the edge', () => {
    const { ctx, put } = context(100, 60)
    stitch(ctx, picture, {
      dpr: 1,
      ground,
      warp: [200, 200, 200],
      edge: new Int16Array(21),
    })
    const colors = new Set<string>()
    for (let i = 0; i < put[0].data.length; i += 4)
      colors.add(put[0].data.slice(i, i + 3).join())
    expect(colors).toContain('1,2,3')
    expect(colors.size).toBeGreaterThan(1)
    expect(Math.max(...put[0].data.filter((_, i) => i % 4 === 0))).toBeLessThan(
      200,
    )
  })

  it('paints only the area asked for', () => {
    const { ctx, put } = context(100, 60)
    const area = { x0: 10.5, x1: 500, y0: -4, y1: 20 }
    stitch(ctx, picture, { dpr: 1, ground, warp: ground, area })
    expect(put[0]).toMatchObject({ x: 10, y: 0, width: 90 })
    expect(put[0].data).toHaveLength(90 * 20 * 4)
    stitch(ctx, picture, {
      dpr: 1,
      ground,
      warp: ground,
      area: { x0: 200, x1: 300, y0: 0, y1: 9 },
    })
    expect(put).toHaveLength(1)
  })
})

describe('clothWorld', () => {
  const node = (id: string, type = 't1') => ({
    id,
    name: id.toUpperCase(),
    slug: id,
    entity_type_id: type,
    has_more: false,
    summary: '',
    degree: 0,
    portrait_media_id: null,
    portrait_thumb_ready: false,
  })
  const edge = (source: string, target: string) => ({
    id: `${source}-${target}`,
    source,
    target,
    type_key: 'ally',
    label: 'ally',
    is_directional: false,
  })
  const overview = (over: Partial<GraphOverviewOut>): GraphOverviewOut => ({
    truncated: false,
    nodes: [],
    edges: [],
    mentions: [],
    ...over,
  })
  const pairs = (w: ClothWorld) =>
    w.links.map(([a, b]) => [w.threads[a].id, w.threads[b].id].sort().join('-'))
  const types = [{ id: 't1', color: '#10b981' }]

  it('gives every entity a thread in its type color', () => {
    const got = clothWorld(
      overview({ nodes: [node('a'), node('b', 'gone')] }),
      types,
      7,
    )
    expect(got.threads).toEqual([
      { id: 'a', name: 'A', color: '#10b981' },
      { id: 'b', name: 'B', color: '#8b8778' },
    ])
    expect(got.count).toBe(7)
  })

  it('has no threads before the overview arrives', () =>
    expect(clothWorld(undefined, types, 4)).toEqual({
      threads: [],
      links: [],
      count: 4,
    }))

  it('joins relationships and text links without repeating a pair', () => {
    const got = clothWorld(
      overview({
        nodes: [node('a'), node('b'), node('c')],
        edges: [edge('a', 'b'), edge('b', 'a')],
        mentions: [
          { source: 'b', target: 'a' },
          { source: 'c', target: 'a' },
          { source: 'c', target: 'c' },
          { source: 'a', target: 'not-shown' },
        ],
      }),
      types,
      3,
    )
    expect(pairs(got).sort()).toEqual(['a-b', 'a-c'])
  })

  it('keeps at most 48 links, those of the focus first, whatever order they came in', () => {
    const nodes = Array.from({ length: 70 }, (_, i) => node(`n${i}`))
    const edges = [
      ...Array.from({ length: 60 }, (_, i) => edge('n0', `n${i + 1}`)),
      edge('n65', 'n66'),
      edge('n67', 'n65'),
    ]
    const got = clothWorld(overview({ nodes, edges }), types, 70, 'n65')
    expect(got.links).toHaveLength(48)
    expect(pairs(got).slice(0, 2).sort()).toEqual(['n65-n66', 'n65-n67'])
    const turned = clothWorld(
      overview({ nodes, edges: [...edges].reverse() }),
      types,
      70,
      'n65',
    )
    expect(pairs(turned)).toEqual(pairs(got))
  })
})

describe('the colors of the cloth', () => {
  const css = readFileSync('src/index.css', 'utf8')

  it.each(MOODS.map((m) => m.key))(
    'are the ones index.css has for %s',
    (mood) => {
      const block = css.match(
        new RegExp(`:root\\[data-mood='${mood}'\\]\\s*\\{([^}]*)\\}`),
      )![1]
      const both = (name: string) => {
        const found = block.match(
          new RegExp(`--color-${name}:\\s*light-dark\\((#\\w+),\\s*(#\\w+)\\)`),
        )!
        return [parseHex(found[1]), parseHex(found[2])]
      }
      const [day, night] = [palette(mood, false), palette(mood, true)]
      expect([day.ground, night.ground]).toEqual(both('ground'))
      expect([day.land[4], night.land[4]]).toEqual(both('hill'))
      expect([day.hero, night.hero]).toEqual(both('hero'))
    },
  )
})
