import type { Mood } from '../moods/moods'

// What each mood weaves with, by day and by night. `ground`, `hero` and the
// nearest land repeat index.css; weave.test.ts keeps them in step.

export type Rgb = [number, number, number]

interface Yarns {
  sky: string[] // top to horizon
  land: string[] // far to near
  sun: [string, string]
  rim: string // light along a ridge
  dye: string // what thread colors are dipped in
  dyed: number // and how deeply
  warp: string // the bare threads below the cloth
  ground: string
  hero: string // a title woven into the hill
}

interface Look {
  ridge: 'jag' | 'wave' | 'dune' | 'hill'
  orb: 'sun' | 'surface' | 'planet' | 'rose'
  day: Yarns
  night: Yarns
}

const LOOKS: Record<Mood, Look> = {
  ember: {
    ridge: 'jag',
    orb: 'sun',
    day: {
      sky: ['#7fb2b4', '#a5c7ba', '#d3d9b8', '#f3d9a4', '#f6b981', '#ee8d62'],
      land: ['#d86f50', '#b65242', '#8f3b39', '#6a2a33', '#4a1c29'],
      sun: ['#fff3cf', '#ffd27a'],
      rim: '#ffd9a8',
      dye: '#4a1c29',
      dyed: 0.18,
      warp: '#b8816f',
      ground: '#fbe3d5',
      hero: '#fff0e2',
    },
    night: {
      sky: ['#2c0d1c', '#471125', '#741a2a', '#a92e2c', '#d9552c', '#f2934a'],
      land: ['#94303a', '#6b2233', '#4a1a2c', '#331324', '#220c19'],
      sun: ['#ffe0a6', '#fbab5c'],
      rim: '#ff9a5a',
      dye: '#ffd2a8',
      dyed: 0.3,
      warp: '#c08a7c',
      ground: '#240d18',
      hero: '#fff0e2',
    },
  },
  sea: {
    ridge: 'wave',
    orb: 'surface',
    day: {
      sky: ['#f2fbea', '#cdeedd', '#9bdcd2', '#66c3c5', '#3ea6b2', '#2a8c9f'],
      land: ['#3b9ca7', '#28808f', '#1c6679', '#154f62', '#0f3b4d'],
      sun: ['#ffffff', '#fbf6c9'],
      rim: '#e4fbef',
      dye: '#0b3140',
      dyed: 0.16,
      warp: '#6fa39f',
      ground: '#dff3ec',
      hero: '#effcf6',
    },
    night: {
      sky: ['#2d9a96', '#137c82', '#0a616e', '#074a5b', '#063848', '#052c3b'],
      land: ['#0d6470', '#0a4d5d', '#083a4a', '#062b39', '#041e2a'],
      sun: ['#d8f8e4', '#8fe0cb'],
      rim: '#79d8c6',
      dye: '#d8f8ee',
      dyed: 0.26,
      warp: '#6fa5a3',
      ground: '#04232f',
      hero: '#effcf6',
    },
  },
  star: {
    ridge: 'dune',
    orb: 'planet',
    day: {
      sky: ['#9fbdea', '#bcd0f0', '#d9e0f2', '#f3dfe2', '#f8cdc6', '#f4b5a8'],
      land: ['#8f9cd4', '#6f7dbd', '#5361a2', '#3d4a86', '#2b3569'],
      sun: ['#fffbe0', '#f7e29a'],
      rim: '#fff2ee',
      dye: '#1b2250',
      dyed: 0.14,
      warp: '#8d99c9',
      ground: '#e6ecfb',
      hero: '#f6f7ff',
    },
    night: {
      sky: ['#0c1233', '#111b4a', '#192a66', '#264383', '#4a72a8', '#9cc4cf'],
      land: ['#3c5a9c', '#283f7c', '#1b2b5e', '#131e46', '#0c1330'],
      sun: ['#f6efb4', '#e7cf86'],
      rim: '#cfe6f2',
      dye: '#e8f0ff',
      dyed: 0.26,
      warp: '#7f8cc4',
      ground: '#0f1534',
      hero: '#f6f7ff',
    },
  },
  parchment: {
    ridge: 'hill',
    orb: 'rose',
    day: {
      sky: ['#ecd9a0', '#e8d397', '#e3cc8c', '#dcc27d', '#d2b56c', '#c4a65d'],
      land: ['#b0a35e', '#84915f', '#53705b', '#3f6159', '#29474a'],
      sun: ['#f7e7b2', '#b63a24'],
      rim: '#f4e6b4',
      dye: '#33260f',
      dyed: 0.3,
      warp: '#a48a4c',
      ground: '#f0dfab',
      hero: '#fbf1cf',
    },
    night: {
      sky: ['#23261d', '#2b2f23', '#363a29', '#454731', '#59583b', '#77704a'],
      land: ['#6b6844', '#51604a', '#3b5046', '#2b3f39', '#1d2d2a'],
      sun: ['#e6c26a', '#c4553a'],
      rim: '#d9c78c',
      dye: '#f0dca4',
      dyed: 0.34,
      warp: '#a08f62',
      ground: '#1f211a',
      hero: '#f8edca',
    },
  },
}

export interface Palette {
  ridge: Look['ridge']
  orb: Look['orb']
  sky: Rgb[]
  land: Rgb[]
  sun: Rgb[]
  rim: Rgb
  dye: Rgb
  dyed: number
  warp: Rgb
  ground: Rgb
  hero: Rgb
}

/** `#rgb` or `#rrggbb`; null for anything else. */
export function parseHex(color: string): Rgb | null {
  const digits = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1]
  if (!digits) return null
  const long =
    digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits
  return [0, 2, 4].map((i) => parseInt(long.slice(i, i + 2), 16)) as Rgb
}

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]

export function palette(mood: Mood, night: boolean): Palette {
  const look = LOOKS[mood]
  const yarns = night ? look.night : look.day
  const color = (hex: string) => parseHex(hex)!
  return {
    ridge: look.ridge,
    orb: look.orb,
    sky: yarns.sky.map(color),
    land: yarns.land.map(color),
    sun: yarns.sun.map(color),
    rim: color(yarns.rim),
    dye: color(yarns.dye),
    dyed: yarns.dyed,
    warp: color(yarns.warp),
    ground: color(yarns.ground),
    hero: color(yarns.hero),
  }
}

/** For an entity whose type isn't known, or has no usable color. */
export const UNKNOWN_COLOR = '#8b8778'

/** A type's color, dyed to sit with the mood's other yarns. */
export function typeColor(color: string, { dye, dyed }: Palette): Rgb {
  return mix(parseHex(color) ?? parseHex(UNKNOWN_COLOR)!, dye, dyed)
}
