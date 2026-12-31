import type { Woven } from './paint'
import { mix, palette, typeColor } from './palettes'

// Finding a thread on the cloth again, to name it and light it up.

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
