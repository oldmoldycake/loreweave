import type { Mood } from '../moods/moods'
import { gridSize } from './loom'
import { palette, type Rgb } from './palettes'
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
const FRAME = 8 // ms in one frame, after which the band it's at is finished
const BAND = 8 // rows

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
  let told: boolean | undefined
  let telling = false
  let takenDown = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame = 0 // set while the shuttle is on its way, or `next` is stitched
  let next: Hung | undefined // being stitched out of sight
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

  /** Stops the shuttle, and drops the picture that was being stitched. */
  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
    next = undefined
    shuttle.style.visibility = 'hidden'
  }

  /** The latest world, or while someone types the one that is there. */
  function wanted() {
    if (look!.still && hung) return hung
    // The old cover stays until the new one has loaded.
    const { world, focus, saves, cover = hung?.cover ?? null } = look!
    return { world, focus, saves, cover }
  }

  function shows(it: Hung) {
    const { world, focus, cover } = wanted()
    return it.world === world && it.focus === focus && it.cover === cover
  }

  /** Paints what differs from what was asked for, as far as it may change now. */
  function settle() {
    clearTimeout(timer)
    if (!look || telling) return
    if (look.still || (next && !shows(next))) stop()
    const now = place()
    if (!now.width || !now.height) return
    if (!hung) {
      if (look.cover !== undefined && !look.still) paint(false)
      return
    }

    // The page changes color or its text reflows at this same moment, so none
    // of this waits for someone to stop typing.
    if (look.mood !== hung.mood || look.night !== hung.night)
      return paint(false)
    if (!sameSize(now, hung.place)) {
      if (next) stop()
      if (look.still) return paint(false)
      timer = setTimeout(paint, RESIZED, true)
      return
    }
    if (!sameTitle(now, hung.place)) return paint(false)

    if (look.still || (frame && !next)) return // a crossing ends on the latest
    // The title changes color and moves when it comes to stand on the hill.
    if (standsOnHill(look.world) !== hung.onHill) return paint(false)
    if (look.saves > hung.saves && !lessMotion()) return cross()
    hung.saves = look.saves
    if (!next && !shows(hung)) prepare()
  }

  /** Paints at once, because the page is waiting. */
  function paint(fade: boolean) {
    clearTimeout(timer)
    stop()
    if (!box.clientWidth || !box.clientHeight) return // hidden meanwhile
    const asked = look
    const onHill = standsOnHill(wanted().world)
    if (onHill !== told) {
      told = onHill
      telling = true
      tell.onHill(onHill)
      telling = false
      if (takenDown) return
    }
    hang(compose(onHill), fade)
    if (look !== asked) settle()
  }

  /** Stitches a picture out of sight, a little in each frame, so that nobody
   * who starts to type has to wait. Shows it when it's complete. */
  function prepare() {
    const coming = (next = compose(hung!.onHill))
    const { place: at, dpr } = coming
    const { cols, rows } = coming.picture
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(at.width * dpr)
    canvas.height = Math.round(at.height * dpr)
    const out = canvas.getContext('2d')!
    let top = 0
    const step = () => {
      const until = performance.now() + FRAME
      for (; top < rows && performance.now() < until; top += BAND)
        sew(out, coming, { from: 0, to: cols, top, end: top + BAND })
      if (top < rows) return void (frame = requestAnimationFrame(step))
      stop()
      hang(coming, true, canvas)
    }
    frame = requestAnimationFrame(step)
  }

  /** Weaves what's wanted, for the place as it is now. */
  function compose(onHill: boolean): Hung {
    const { world, focus, cover, saves } = wanted()
    const at = place()
    const { width, height, title } = at
    const { mood, night } = look!
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const { cw, ch } = stitchSize(width, dpr)
    const edge = cut(world.count, onHill, at, dpr)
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
    return {
      picture,
      edge,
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
  }

  /** Puts a picture in the place of the old one, from a canvas if it's there. */
  function hang(coming: Hung, fade: boolean, from?: HTMLCanvasElement) {
    const { place: at, onHill, dpr } = coming
    endFade()
    // Text changes its color with the hill, and would lie on the old picture.
    if (fade && hung?.onHill === onHill && !lessMotion()) fadeOut()
    cloth.width = Math.round(at.width * dpr)
    cloth.height = Math.round(at.height * dpr)
    // Not the height of the page: a keyboard would squeeze the picture.
    cloth.style.height = `${at.height}px`
    hung = coming
    if (from) ctx!.drawImage(from, 0, 0)
    else sew(ctx!, hung)
    tell.woven(hung)
  }

  /** Puts stitches on a canvas; `area` in stitches, or all of them. */
  function sew(
    out: CanvasRenderingContext2D,
    { picture, edge, mood, night, dpr }: Hung,
    area?: { from: number; to: number; top: number; end?: number },
  ) {
    const { ground, warp } = palette(mood, night)
    const { cw, ch } = picture
    stitch(out, picture, {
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
    stop()
    const { picture, place: at, dpr, onHill } = hung!
    const { cols, ch } = picture
    // From the edge as it is, which an earlier crossing may have left halfway.
    const { edge } = (hung = { ...hung!, edge: hung!.edge.slice() })
    const goal = cut(look!.world.count, onHill, at, dpr)
    const to = goal.map((r, c) => Math.max(r, edge[c]))
    // At least one row for each crossing, even if it's one that was there.
    const from = edge.map((r, c) => clamp(r, 0, Math.max(0, to[c] - CROSSINGS)))
    const top = Math.min(...from) - 1
    const [first, last] = [Math.max(...from), Math.max(...to)]
    if (from.some((r, c) => r < edge[c])) {
      const end = Math.max(...edge) + 1
      edge.set(from)
      sew(ctx!, hung, { from: 0, to: cols, top, end })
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
      sew(ctx!, hung!, { from: a - 1, to: b + 1, top })
      done = passed

      const way = t * (at.width + SHUTTLE.width + 6)
      const x = right ? way - SHUTTLE.width - 3 : at.width - way
      const row = first + ((last - first) * (pass + 0.5)) / CROSSINGS
      const y = row * ch - SHUTTLE.height / 2
      const turned = right ? '' : ' scaleX(-1)'
      shuttle.style.transform = `translate(${x}px, ${y}px)${turned}`
      shuttle.style.visibility = 'visible'
      if (t === 1) {
        if (++pass === CROSSINGS) {
          stop()
          hung!.saves = look!.saves
          return settle()
        }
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
      stop()
      endFade()
      observer.disconnect()
      fonts?.removeEventListener('loadingdone', settle)
    },
  }
}
