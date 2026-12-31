import type { Rgb } from './palettes'
import type { Picture } from './weave'

// Turning a picture of stitches into something that reads as weaving.

export const clamp = (x: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, x))

/** A number from 0 up to 1 that looks like chance and is the same every time. */
export function hash(n: number): number {
  let x = (n * 374761393 + 668265263) | 0
  x = Math.imul(x ^ (x >>> 13), 1274126177)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}

/** The lower edge of the cloth steps down in blocks, as on a real loom. */
export function frontEdge(cols: number, row: number): Int16Array {
  const edge = new Int16Array(cols)
  for (let c = 0, block = 1; c < cols; block++) {
    const wide = 5 + Math.floor(hash(block) * 17)
    const lift = Math.floor(hash(block + 500) * 13)
    for (let i = 0; i < wide && c < cols; i++, c++) edge[c] = row - lift
  }
  return edge
}

/** How bright each pixel of one stitch is: lit in the middle, dim at the rim. */
function stitchShade(width: number, height: number): Float32Array {
  const shade = new Float32Array(width * height)
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const u = ((i + 0.5) / width) * 2 - 1
      const v = ((j + 0.5) / height) * 2 - 1
      shade[j * width + i] = 1.13 - 0.3 * u * u - 0.24 * v * v - 0.05 * v
    }
  return shade
}

// No two yarns take a dye quite alike.
const YARN = new Float32Array(1024).map((_, i) => 0.93 + hash(i + 77) * 0.14)

// One pixel as canvas image data holds it, on a little-endian machine.
const pixel = (r: number, g: number, b: number) =>
  0xff000000 | (b << 16) | (g << 8) | r

/**
 * Shades stitches onto a canvas. Below `edge` (a row for every column) only
 * bare threads hang over the ground. `area` is in device pixels.
 */
export function stitch(
  ctx: CanvasRenderingContext2D,
  picture: Picture,
  o: {
    dpr: number
    edge?: Int16Array
    ground: Rgb
    warp: Rgb
    area?: { x0: number; x1: number; y0: number; y1: number }
  },
): void {
  const { dpr, edge, ground, warp, area } = o
  const x0 = Math.max(0, Math.floor(area?.x0 ?? 0))
  const y0 = Math.max(0, Math.floor(area?.y0 ?? 0))
  const x1 = Math.min(ctx.canvas.width, Math.ceil(area?.x1 ?? Infinity))
  const y1 = Math.min(ctx.canvas.height, Math.ceil(area?.y1 ?? Infinity))
  if (x1 <= x0 || y1 <= y0) return

  // A stitch in device pixels.
  const wide = Math.max(2, Math.round(picture.cw * dpr))
  const tall = Math.max(2, Math.round(picture.ch * dpr))
  const half = wide >> 1
  const shade = stitchShade(wide, tall)
  const height = ctx.canvas.height
  const hanging = Math.max(1, Math.round(dpr * 1.1)) // half a bare thread's width
  // A dark thread on a light ground can be nearly solid; a light one can't.
  const strength = ground[0] + ground[1] + ground[2] > 380 ? 0.95 : 0.62
  const bare = pixel(...ground)

  const out = ctx.createImageData(x1 - x0, y1 - y0)
  const buffer = new Uint32Array(out.data.buffer)
  for (let y = y0, at = 0; y < y1; y++) {
    const r = Math.min(picture.rows - 1, Math.floor(y / tall))
    const inRow = (y % tall) * wide
    const brick = r & 1 ? half : 0 // every other row sits half a stitch over
    for (let x = x0; x < x1; x++, at++) {
      const c = Math.min(picture.cols - 1, Math.floor((x + brick) / wide))
      if (edge && r >= edge[c]) {
        if (Math.abs((x % wide) - half) >= hanging) {
          buffer[at] = bare
          continue
        }
        // Each thread fades out after its own length.
        const thread = Math.floor(x / wide)
        const below = (r - edge[c]) / Math.max(1, height / tall - edge[c])
        const a = clamp(
          (0.62 + 0.38 * hash(thread + 40) - below) * 1.5,
          0,
          strength,
        )
        buffer[at] = pixel(
          ground[0] + (warp[0] - ground[0]) * a,
          ground[1] + (warp[1] - ground[1]) * a,
          ground[2] + (warp[2] - ground[2]) * a,
        )
        continue
      }
      const i = (r * picture.cols + c) * 3
      const light =
        shade[inRow + ((x + brick) % wide)] * YARN[(c * 13 + r * 57) & 1023]
      buffer[at] = pixel(
        Math.min(255, picture.px[i] * light),
        Math.min(255, picture.px[i + 1] * light),
        Math.min(255, picture.px[i + 2] * light),
      )
    }
  }
  ctx.putImageData(out, x0, y0)
}
