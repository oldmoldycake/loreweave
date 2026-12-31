import { gridSize } from './loom'
import type { Rgb } from './palettes'
import { clamp, frontEdge } from './stitch'
import { stitchSize, wovenShare } from './weave'

// Fitting the cloth to its place: how much room there is, where the title lies,
// where the lower edge goes, and how cover art fills it.

const ABOVE_TITLE = 26
const BELOW_TITLE = 24

export interface Place {
  width: number
  height: number
  title?: { top: number; bottom: number; right: number } // from the cloth's corner
}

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

export function measure(box: HTMLElement, title: HTMLElement | null): Place {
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

export const sameSize = (a: Place, b: Place) =>
  a.width === b.width && a.height === b.height

export function sameTitle({ title: a }: Place, { title: b }: Place) {
  if (!a || !b) return a === b
  return (['top', 'bottom', 'right'] as const).every(
    (side) => Math.abs(a[side] - b[side]) < 1,
  )
}

/** The lower edge of the cloth: above a title, or below one that stands on the hill. */
export function cut(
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
export function coverStitches(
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
