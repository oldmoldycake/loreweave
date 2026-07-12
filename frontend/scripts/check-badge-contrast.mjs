#!/usr/bin/env node
// Badge contrast checker — verifies WCAG AA (4.5:1) for the derived
// text/wash colors that `Badge` in src/components/ui.tsx computes from a
// DB-driven entity-type `color`:
//
//   backgroundColor: color-mix(in oklab, color 16%, var(--color-surface))
//   color:           color-mix(in oklab, color 30%, var(--color-ink))
//
// Replicates CSS `color-mix(in oklab, ...)` as linear interpolation of
// OKLab coordinates using Bjorn Ottosson's reference sRGB<->OKLab matrices
// (the math CSS Color 4 cites normatively), then computes WCAG 2.x relative
// luminance and contrast ratios. See .superpowers/sdd/task-1-report.md,
// section "## Fix report", for the full derivation and the N-sweep that
// picked 30%/16% as the largest mix ratios that still clear 4.5:1 for every
// sRGB color in both themes (32% already fails at 4.37:1 near-white).
//
// Checks: the 8 seeded entity-type colors, #23305a/#c9a227 (used elsewhere
// in the token set), and the known global worst case #ffffff — each against
// both themes' surface/ink tokens. Exits nonzero if any cell falls below
// 4.5:1.

const TEXT_MIX = 30 // color-mix(in oklab, color 30%, var(--color-ink))
const WASH_MIX = 16 // color-mix(in oklab, color 16%, var(--color-surface))
const AA_THRESHOLD = 4.5

const THEMES = {
  light: { surface: '#eae7de', ink: '#23305a' },
  dark: { surface: '#1c2440', ink: '#e8e4d8' },
}

const SEEDED_COLORS = [
  '#6366f1',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#d946ef',
  '#f43f5e',
  '#84cc16',
  '#06b6d4',
]
const EXTRA_COLORS = ['#23305a', '#c9a227']
const WORST_CASE_COLORS = ['#ffffff']

const CHECK_COLORS = [...SEEDED_COLORS, ...EXTRA_COLORS, ...WORST_CASE_COLORS]

// ---- sRGB <-> linear-light sRGB ----
function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}
function linearToSrgb(c) {
  const clamped = Math.min(1, Math.max(0, c))
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055
}

function hexToLinearRgb(hex) {
  const n = hex.replace('#', '')
  const r = parseInt(n.slice(0, 2), 16) / 255
  const g = parseInt(n.slice(2, 4), 16) / 255
  const b = parseInt(n.slice(4, 6), 16) / 255
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)]
}

// ---- linear-light sRGB <-> OKLab (Ottosson reference matrices) ----
function linearRgbToOklab([r, g, b]) {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b

  const l_ = Math.cbrt(l)
  const m_ = Math.cbrt(m)
  const s_ = Math.cbrt(s)

  return [
    0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  ]
}

function oklabToLinearRgb([L, a, b]) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.291485548 * b

  const l = l_ ** 3
  const m = m_ ** 3
  const s = s_ ** 3

  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

// ---- color-mix(in oklab, colorHex P%, otherHex) ----
function oklabMix(colorHex, otherHex, pctColor) {
  const p = pctColor / 100
  const lab1 = linearRgbToOklab(hexToLinearRgb(colorHex))
  const lab2 = linearRgbToOklab(hexToLinearRgb(otherHex))
  const mixed = lab1.map((v, i) => p * v + (1 - p) * lab2[i])
  return oklabToLinearRgb(mixed).map(linearToSrgb)
}

// ---- WCAG 2.x relative luminance & contrast ratio ----
function relativeLuminance([r, g, b]) {
  const [lr, lg, lb] = [r, g, b].map(srgbToLinear)
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}

function contrastRatio(rgbA, rgbB) {
  const a = relativeLuminance(rgbA)
  const b = relativeLuminance(rgbB)
  const lighter = Math.max(a, b)
  const darker = Math.min(a, b)
  return (lighter + 0.05) / (darker + 0.05)
}

function toHex([r, g, b]) {
  const c = (v) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${c(r)}${c(g)}${c(b)}`
}

// ---- run checks ----
let worst = Infinity
let worstLabel = ''
let anyFailed = false

console.log(
  `Badge contrast check — text=${TEXT_MIX}% color / wash=${WASH_MIX}% color, threshold ${AA_THRESHOLD}:1\n`,
)

for (const [themeName, tokens] of Object.entries(THEMES)) {
  console.log(`## ${themeName} theme  (surface=${tokens.surface}  ink=${tokens.ink})`)
  for (const color of CHECK_COLORS) {
    const wash = oklabMix(color, tokens.surface, WASH_MIX)
    const text = oklabMix(color, tokens.ink, TEXT_MIX)
    const ratio = contrastRatio(text, wash)
    const pass = ratio >= AA_THRESHOLD
    if (!pass) anyFailed = true
    if (ratio < worst) {
      worst = ratio
      worstLabel = `${color} (${themeName})`
    }
    console.log(
      `  ${color}  text=${toHex(text)}  wash=${toHex(wash)}  ${ratio.toFixed(3)}:1  ${pass ? 'PASS' : 'FAIL'}`,
    )
  }
  console.log('')
}

console.log(`Worst case checked: ${worstLabel} = ${worst.toFixed(3)}:1`)
console.log(anyFailed ? 'RESULT: FAIL — some cell(s) below 4.5:1' : 'RESULT: PASS — all checked cells >= 4.5:1')

process.exit(anyFailed ? 1 : 0)
