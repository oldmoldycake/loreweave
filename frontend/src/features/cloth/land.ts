import {
  chance,
  hatch,
  NARROW,
  noise,
  reachPast,
  setStitch,
  smooth,
  type Scene,
} from './loom'
import { mix, type Palette } from './palettes'
import { clamp, hash } from './stitch'
import type { Strand } from './threads'

// Hills in front of it all, with one big one where a title stands.

const RIDGES: Record<
  Palette['ridge'],
  {
    /** How much of the big hill there is at `u`: 1 on the left, 0 on the right. */
    slope: (u: number) => number
    /** How far right the slope leaves it whole. */
    plateau: number
    /** How far one entity raises the ground, `d` being how far off it is, in widths. */
    rise: (d: number) => number
    /** How far the ridge line of `layer` dips below (or climbs above) level at x. */
    dip: (x: number, layer: number) => number
  }
> = {
  jag: {
    plateau: 0.51,
    slope: (u) =>
      0.62 * smooth((0.68 - u) / 0.17) + 0.38 * smooth((0.9 - u) / 0.2),
    rise: (d) => Math.max(0, 1 - d) * 1.5,
    dip: (x, l) => -(noise(x / 34, l) + noise(x / 11, l + 9) * 0.5) * 20,
  },
  wave: {
    plateau: 0.44,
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
    plateau: 0.48,
    slope: (u) =>
      0.8 * smooth((0.78 - u) / 0.3) ** 1.5 + 0.2 * smooth((1.05 - u) / 0.35),
    rise: (d) => Math.exp(-d * d * 2.2),
    dip: (x, l) => Math.sin(x / 190 + l * 1.7) * 13,
  },
  hill: {
    plateau: 0.5,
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
export function paintLand(scene: Scene, strands: Strand[]) {
  const { picture, colors, width, height, hillTop } = scene
  const { cols, rows, cw, ch, owner } = picture
  const { land, rim, ridge } = colors
  const { slope, plateau, rise, dip } = RIDGES[ridge]
  // Under a long title the big hill's slope starts that much further right.
  const further = reachPast(plateau, scene)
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
        const share = narrow ? 1 : slope(u - further)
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
          if (u - further > 0.62 && hatch(c, r) < (face - 0.8) * 3 * near)
            color = land[2]
        }
        if (deep < ch * (l < 3 ? 2 : 1))
          color = mix(land[l], rim, 0.8 - l * 0.12)
        else if (
          ridge === 'wave' &&
          !bigHill && // its foam would lie behind the title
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
