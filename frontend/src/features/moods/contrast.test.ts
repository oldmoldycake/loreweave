/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MOODS } from './moods'

// Every mood has to keep text readable, by day and by night. The colors are
// read from the stylesheet itself, so a changed value can't slip past.
const css = readFileSync('src/index.css', 'utf8')
const TIMES = ['day', 'night'] as const

type Rgb = number[] // sRGB, 0..1

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)

function block(mood: string): string {
  const found = css.match(new RegExp(`:root\\[data-mood='${mood}'\\]\\s*\\{([^}]*)\\}`))
  if (!found) throw new Error(`index.css has no block for the mood ${mood}`)
  return found[1]
}

const names = (mood: string) => [...block(mood).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]).sort()

function colors(mood: string, time: (typeof TIMES)[number]) {
  const pairs = block(mood).matchAll(
    /--color-([\w-]+):\s*light-dark\(\s*(#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\s*\)/g,
  )
  const all = new Map([...pairs].map((m) => [m[1], rgb(time === 'day' ? m[2] : m[3])]))
  return (name: string) => {
    const color = all.get(name)
    if (!color) throw new Error(`${mood} has no --color-${name}`)
    return color
  }
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toSrgb = (c: number) => {
  const x = Math.min(1, Math.max(0, c))
  return x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055
}

const luminance = (color: Rgb) => {
  const [r, g, b] = color.map(toLinear)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (a: Rgb, b: Rgb) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

/** A see-through color over a solid one, as `bg-primary/10` paints it. */
const tint = (color: Rgb, alpha: number, under: Rgb) =>
  color.map((c, i) => alpha * c + (1 - alpha) * under[i])

// `color-mix(in oklab, …)`, the math of scripts/check-badge-contrast.mjs.
function toOklab(color: Rgb): number[] {
  const [r, g, b] = color.map(toLinear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function fromOklab([L, a, b]: number[]): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(toSrgb)
}

const mix = (color: number[], share: number, other: number[]) =>
  fromOklab(color.map((v, i) => share * v + (1 - share) * other[i]))

// Any color an entity type can have.
const STEPS = Array.from({ length: 18 }, (_, i) => i / 17)
const TYPE_COLORS = STEPS.flatMap((r) =>
  STEPS.flatMap((g) => STEPS.map((b) => toOklab([r, g, b]))),
)

/** [what, text, what's behind it] */
function pairs(c: (name: string) => Rgb): [string, Rgb, Rgb][] {
  const all: [string, Rgb, Rgb][] = []
  const add = (text: string, behind: string, color = c(behind)) =>
    all.push([`${text} on ${behind}`, c(text), color])

  for (const behind of ['ground', 'surface']) {
    for (const text of ['ink', 'ink-muted', 'ink-faint', 'primary', 'primary-strong', 'danger', 'note-ink'])
      add(text, behind)
    const washed = tint(c('primary'), 0.1, c(behind))
    for (const text of ['ink', 'ink-muted', 'ink-faint', 'primary'])
      all.push([`${text} on a primary wash over ${behind}`, c(text), washed])
    all.push([`danger on a danger wash over ${behind}`, c('danger'), tint(c('danger'), 0.1, c(behind))])
    // What was put in, in TextDiff.
    all.push([`ink on added text over ${behind}`, c('ink'), tint(c('primary'), 0.15, c(behind))])
    // The button that deletes something, under the pointer.
    all.push([`on-accent on danger/90 over ${behind}`, c('on-accent'), tint(c('danger'), 0.9, c(behind))])
  }
  // A linked entity's card under the pointer, in LinkedCards.
  const card = mix(toOklab(c('surface')), 0.88, toOklab(c('ink')))
  for (const text of ['ink', 'ink-muted']) all.push([`${text} on a card under the pointer`, c(text), card])
  // `::selection` in index.css; the story turns all its text into ink there.
  all.push(['ink on selected text', c('ink'), tint(c('primary'), 0.28, c('ground'))])
  for (const text of ['ink', 'ink-muted', 'note-ink']) add(text, 'note-wash')
  for (const behind of ['primary', 'primary-strong', 'danger']) add('on-accent', behind)
  add('hill', 'hero')
  add('hero', 'hill')
  all.push(['hero on the brightest stitch of hill', c('hero'), c('hill').map((v) => Math.min(1, v * 1.2))])
  return all
}

describe('the colors of a mood', () => {
  it('are the same names in every mood', () => {
    for (const { key } of MOODS) expect(names(key)).toEqual(names('ember'))
  })

  describe.each(MOODS)('$key', ({ key: mood }) => {
    it.each(TIMES)('keeps text readable by %s', (time) => {
      const tooFaint = pairs(colors(mood, time))
        .map(([what, text, behind]) => ({ what, ratio: contrast(text, behind) }))
        .filter(({ ratio }) => ratio < 4.5)
      expect(tooFaint).toEqual([])
    })

    it.each(TIMES)('keeps type badges readable by %s', (time) => {
      const c = colors(mood, time)
      const ink = toOklab(c('ink'))
      const surface = toOklab(c('surface'))
      const worst = TYPE_COLORS.reduce(
        (low, color) => Math.min(low, contrast(mix(color, 0.3, ink), mix(color, 0.16, surface))),
        Infinity,
      )
      expect(worst).toBeGreaterThanOrEqual(4.5)
    })
  })
})
