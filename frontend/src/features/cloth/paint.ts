import type { Mood } from '../moods/moods'
import { gridSize } from './loom'
import { mix, palette, typeColor, type Rgb } from './palettes'
import { clamp, frontEdge, stitch } from './stitch'
import {
  stitchSize,
  weave,
  wovenShare,
  type ClothWorld,
  type Picture,
} from './weave'

// Hangs a world's cloth on the page. Cloth.tsx says what it should show; this
// measures, decides when to paint, and sends the shuttle across after a save.
// There's no React in here.

// From this many entities on, a title stands on the hill. Below, the cloth is
// too short and ends above it.
const HILL_FROM = 20
const ABOVE_TITLE = 26
const BELOW_TITLE = 24

const RESIZED = 80 // ms without another change of size
const FADE = 900
const CROSSING = 520
const CROSSINGS = 3
const SHUTTLE = { width: 74, height: 18 }

export interface Look {
  mood: Mood
  night: boolean
  world: ClothWorld
  focus?: string
  /** null without cover art or when it failed, undefined while it loads. */
  cover: HTMLImageElement | null | undefined
  title: HTMLElement | null
  saves: number
  still: boolean
}

/** What is on the canvas, for finding threads on it. */
export interface Woven {
  picture: Picture
  edge: Int16Array
  mood: Mood
  night: boolean
  world: ClothWorld
}

interface Place {
  width: number
  height: number
  title?: { top: number; bottom: number; right: number } // from the cloth's corner
}

interface Hung extends Woven {
  focus?: string
  cover: HTMLImageElement | null
  saves: number
  place: Place
  onHill: boolean
  dpr: number
}

const lessMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Where a phone would show its keyboard. */
const isWriting = () =>
  !!document.activeElement?.matches(
    'input, textarea, [contenteditable]:not([contenteditable="false"])',
  )

/** Where the title's words and buttons end, which can be far short of its box. */
function rightEnd(title: HTMLElement): number {
  const range = document.createRange()
  const nodes = document.createTreeWalker(
    title,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
  )
  let right = -Infinity
  while (nodes.nextNode()) {
    const node = nodes.currentNode
    let boxes: DOMRectList
    if (node instanceof Element) {
      if (!node.matches('a, button, input, select, textarea, img, svg')) continue
      boxes = node.getClientRects()
    } else {
      range.selectNodeContents(node)
      boxes = range.getClientRects()
    }
    for (const box of boxes) if (box.width) right = Math.max(right, box.right)
  }
  return right === -Infinity ? title.getBoundingClientRect().right : right
}

function measure(box: HTMLElement, title: HTMLElement | null): Place {
  const place = { width: box.clientWidth, height: box.clientHeight }
  if (!title) return place
  const from = box.getBoundingClientRect()
  const { top, bottom } = title.getBoundingClientRect()
  return {
    ...place,
    title: {
      top: top - from.top,
      bottom: bottom - from.top,
      right: rightEnd(title) - from.left,
    },
  }
}

const sameSize = (a: Place, b: Place) =>
  a.width === b.width && a.height === b.height

function sameTitle({ title: a }: Place, { title: b }: Place) {
  if (!a || !b) return a === b
  return (['top', 'bottom', 'right'] as const).every(
    (side) => Math.abs(a[side] - b[side]) < 1,
  )
}

/** The lower edge of the cloth: above a title, or below one that stands on the hill. */
function cut(
  count: number,
  onHill: boolean,
  { width, height, title }: Place,
  dpr: number,
) {
  const { cw, ch } = stitchSize(width, dpr)
  const { cols, rows } = gridSize(width, height, cw, ch)
  let row = Math.round((height * wovenShare(count)) / ch)
  if (title && !onHill)
    row = clamp(Math.floor((title.top - ABOVE_TITLE) / ch), 0, row)
  const edge = frontEdge(cols, row)
  if (!title || !onHill) return edge
  const below = Math.min(rows, Math.ceil((title.bottom + BELOW_TITLE) / ch))
  const short = below - Math.min(...edge)
  return short > 0 ? edge.map((r) => Math.min(rows, r + short)) : edge
}

/** Cover art as one color for each stitch, filling the cloth. `ground` shows
 * where the art is transparent. */
function coverStitches(
  image: HTMLImageElement,
  { width, height }: Place,
  cw: number,
  ch: number,
  ground: Rgb,
) {
  const { cols, rows } = gridSize(width, height, cw, ch)
  const { naturalWidth, naturalHeight } = image
  const scale = Math.max(width / naturalWidth, height / naturalHeight)
  const [w, h] = [width / scale, height / scale]
  try {
    const canvas = document.createElement('canvas')
    canvas.width = cols
    canvas.height = rows
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.fillStyle = `rgb(${ground.join(' ')})`
    ctx.fillRect(0, 0, cols, rows)
    const [x, y] = [(naturalWidth - w) / 2, (naturalHeight - h) / 2]
    ctx.drawImage(image, x, y, w, h, 0, 0, cols, rows)
    return ctx.getImageData(0, 0, cols, rows).data
  } catch {
    return undefined // some browsers keep images from being read
  }
}

/**
 * Returns null where there's no canvas to paint on. `onHill` is told whether
 * the title stands on the hill, before the picture that makes it so.
 */
export function hangCloth(
  parts: {
    box: HTMLElement
    cloth: HTMLCanvasElement
    ghost: HTMLCanvasElement
    shuttle: SVGElement
  },
  tell: { onHill: (onHill: boolean) => void; woven: (woven: Woven) => void },
) {
  const { box, cloth, ghost, shuttle } = parts
  const ctx = cloth.getContext('2d')
  if (!ctx) return null

  let look: Look | undefined // as asked for
  let hung: Hung | undefined // as painted
  // As it is on the canvas, also in the middle of a crossing.
  let edge: Int16Array = new Int16Array()
  let told: boolean | undefined
  let telling = false
  let takenDown = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame = 0 // set while the shuttle is on its way
  let fading: Animation | undefined

  function place(): Place {
    const now = measure(box, look!.title)
    // A phone's keyboard takes height away and gives it back.
    const keyboard =
      hung &&
      now.width === hung.place.width &&
      now.height !== hung.place.height &&
      isWriting()
    return keyboard ? hung!.place : now
  }

  const standsOnHill = (world: ClothWorld) =>
    !!look!.title && world.count >= HILL_FROM

  function stopShuttle() {
    cancelAnimationFrame(frame)
    frame = 0
    shuttle.style.visibility = 'hidden'
  }

  /** Paints what differs from what was asked for, as far as it may change now. */
  function settle() {
    clearTimeout(timer)
    if (!look || telling) return
    if (look.still) stopShuttle()
    const now = place()
    if (!now.width || !now.height) return
    if (!hung) {
      if (look.cover !== undefined && !look.still) paint(false)
      return
    }

    // The page changes color or its text reflows at this same moment, so none
    // of this waits for someone to stop typing.
    if (look.mood !== hung.mood || look.night !== hung.night)
      return paint(!look.still)
    if (!sameSize(now, hung.place)) {
      if (look.still) return paint(false)
      timer = setTimeout(paint, RESIZED, true)
      return
    }
    if (!sameTitle(now, hung.place)) return paint(false)

    if (look.still || frame) return // a crossing ends on the latest world
    if (look.saves > hung.saves) return cross()
    hung.saves = look.saves
    if (
      look.world !== hung.world ||
      look.focus !== hung.focus ||
      (look.cover !== undefined && look.cover !== hung.cover)
    )
      paint(true)
  }

  function paint(fade: boolean) {
    clearTimeout(timer)
    stopShuttle()
    if (!box.clientWidth || !box.clientHeight) return // hidden meanwhile
    const asked = look!
    const { world, focus, saves } = asked.still && hung ? hung : asked
    const cover =
      hung && (asked.still || asked.cover === undefined)
        ? hung.cover
        : (asked.cover ?? null)
    const onHill = standsOnHill(world)
    if (onHill !== told) {
      told = onHill
      telling = true
      tell.onHill(onHill)
      telling = false
      if (takenDown) return
    }

    const at = place()
    const { width, height, title } = at
    const { mood, night } = asked
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const { cw, ch } = stitchSize(width, dpr)
    edge = cut(world.count, onHill, at, dpr)
    const picture = weave({
      width,
      height,
      cw,
      ch,
      mood,
      night,
      world,
      focus,
      cover: cover
        ? coverStitches(cover, at, cw, ch, palette(mood, night).ground)
        : undefined,
      hillTop: onHill ? title?.top : undefined,
      hillRight: onHill ? title?.right : undefined,
      bottom: Math.max(...edge) * ch,
    })

    endFade()
    // Text changes its color with the hill, and would lie on the old picture.
    if (fade && hung?.onHill === onHill && !lessMotion()) fadeOut()
    cloth.width = Math.round(width * dpr)
    cloth.height = Math.round(height * dpr)
    // Not the height of the page: a keyboard would squeeze the picture.
    cloth.style.height = `${height}px`
    hung = {
      picture,
      edge: edge.slice(),
      mood,
      night,
      world,
      focus,
      cover,
      saves,
      place: at,
      onHill,
      dpr,
    }
    sew()
    tell.woven(hung)
    if (look !== asked) settle()
  }

  /** Puts stitches on the canvas; `area` in stitches, or all of them. */
  function sew(area?: { from: number; to: number; top: number; end?: number }) {
    const { picture, mood, night, dpr } = hung!
    const { ground, warp } = palette(mood, night)
    const { cw, ch } = picture
    stitch(ctx!, picture, {
      dpr,
      edge,
      ground,
      warp,
      area: area && {
        x0: area.from * cw * dpr,
        x1: area.to * cw * dpr,
        y0: area.top * ch * dpr,
        y1: (area.end ?? Infinity) * ch * dpr,
      },
    })
  }

  /** Leaves a copy of the picture lying on top, and lets it fade. */
  function fadeOut() {
    ghost.width = cloth.width
    ghost.height = cloth.height
    ghost.style.height = cloth.style.height
    ghost.getContext('2d')!.drawImage(cloth, 0, 0)
    fading = ghost.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: FADE,
      easing: 'ease',
    })
    fading.onfinish = endFade
  }

  function endFade() {
    fading?.cancel()
    fading = undefined
    ghost.width = 0 // the copy is as large as the cloth; don't keep it
  }

  /** The shuttle crosses a few times and leaves new rows of the old picture
   * behind. Then the new one fades in. */
  function cross() {
    const { picture, place: at, dpr, onHill } = hung!
    const { world } = look!
    if (lessMotion() || standsOnHill(world) !== onHill) return paint(true)
    const { cols, ch } = picture
    const goal = cut(world.count, onHill, at, dpr)
    const to = hung!.edge.map((r, c) => Math.max(r, goal[c]))
    // At least one row for each crossing, even if it's one that was there.
    const from = edge.map((r, c) => clamp(r, 0, Math.max(0, to[c] - CROSSINGS)))
    const top = Math.min(...from) - 1
    const [first, last] = [Math.max(...from), Math.max(...to)]
    if (from.some((r, c) => r < edge[c])) {
      const end = Math.max(...edge) + 1
      edge = from.slice()
      sew({ from: 0, to: cols, top, end })
    }

    let pass = 0
    let began: number | undefined
    let done = 0 // columns the shuttle has passed
    const step = (now: number) => {
      began ??= now
      const t = clamp((now - began) / CROSSING)
      const right = pass % 2 === 0
      const passed = Math.round(t * cols)
      const [a, b] = right ? [done, passed] : [cols - passed, cols - done]
      for (let c = a; c < b; c++)
        edge[c] =
          from[c] + Math.round(((to[c] - from[c]) * (pass + 1)) / CROSSINGS)
      sew({ from: a - 1, to: b + 1, top })
      done = passed

      const way = t * (at.width + SHUTTLE.width + 6)
      const x = right ? way - SHUTTLE.width - 3 : at.width - way
      const row = first + ((last - first) * (pass + 0.5)) / CROSSINGS
      const y = row * ch - SHUTTLE.height / 2
      const turned = right ? '' : ' scaleX(-1)'
      shuttle.style.transform = `translate(${x}px, ${y}px)${turned}`
      shuttle.style.visibility = 'visible'
      if (t === 1) {
        if (++pass === CROSSINGS) return paint(true)
        began = undefined
        done = 0
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  }

  const observer = new ResizeObserver(settle)
  observer.observe(box)
  // A title's own font can widen its lines without changing its box.
  const fonts = document.fonts as FontFaceSet | undefined
  fonts?.addEventListener('loadingdone', settle)

  return {
    /** Shows `next`, now or when nobody types anymore. */
    show(next: Look) {
      const old = look?.title
      look = next
      // Only one that is under way: playing a finished one would start it over.
      if (next.still && fading?.playState === 'running') fading.pause()
      if (!next.still && fading?.playState === 'paused') fading.play()
      if (next.title !== old) {
        if (old) observer.unobserve(old)
        if (next.title) observer.observe(next.title)
      }
      settle()
    },
    takeDown() {
      takenDown = true
      clearTimeout(timer)
      stopShuttle()
      endFade()
      observer.disconnect()
      fonts?.removeEventListener('loadingdone', settle)
    },
  }
}

/** The thread at a point on the cloth, or close to it; -1 for none. */
export function threadAt(
  { picture, edge }: Woven,
  x: number,
  y: number,
): number {
  const { cols, rows, cw, ch, owner } = picture
  const c = Math.floor(x / cw)
  if (c < 0 || c >= cols) return -1
  for (const near of [0, -1, 1, -2, 2, -3, 3]) {
    const r = Math.round(y / ch) + near
    if (r < 0 || r >= Math.min(rows, edge[c])) continue
    if (owner[r * cols + c] >= 0) return owner[r * cols + c]
  }
  return -1
}

/** A line along the middle of a thread wherever it shows, as an SVG path. */
export function threadLine(
  { picture, edge, mood, night, world }: Woven,
  thread: number,
) {
  const { cols, rows, cw, ch, owner } = picture
  let d = ''
  let drawing = false
  let tall = 1
  for (let c = 0; c < cols; c++) {
    let first = -1
    let last = -1
    for (let r = 0; r < Math.min(rows, edge[c]); r++)
      if (owner[r * cols + c] === thread) {
        if (first < 0) first = r
        last = r
      }
    if (first >= 0) {
      tall = Math.max(tall, Math.min(5, last - first + 1))
      const y = ((first + last + 1) / 2) * ch
      d += `${drawing ? 'L' : 'M'}${(c * cw).toFixed(1)} ${y.toFixed(1)}`
    }
    drawing = first >= 0
  }
  const own = typeColor(world.threads[thread].color, palette(mood, night))
  const color = mix(own, [255, 255, 255], 0.55).map(Math.round)
  return { d, color: `rgb(${color.join(' ')})`, width: tall * ch }
}
