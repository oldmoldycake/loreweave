import { hatch, NARROW, noise, setStitch, type Scene } from './loom'
import { mix } from './palettes'
import { clamp, hash } from './stitch'
import type { Picture } from './weave'

// What lies behind the threads: cover art, or a sky with a sun or planet.

export function paintCover(picture: Picture, cover: Uint8ClampedArray) {
  for (let r = 0; r < picture.rows; r++)
    for (let c = 0; c < picture.cols; c++) {
      const i = (r * picture.cols + c) * 4
      setStitch(picture, c, r, [cover[i], cover[i + 1], cover[i + 2]])
    }
}

/** The sky, and whatever hangs in it. */
export function paintSky({ picture, colors, width, height }: Scene) {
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
