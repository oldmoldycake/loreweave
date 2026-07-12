import { useState } from 'react'

export type ThemePreference = 'system' | 'light' | 'dark'

const STORAGE_KEY = 'loreweave-theme'
const ORDER: ThemePreference[] = ['system', 'light', 'dark']
const LABEL: Record<ThemePreference, string> = {
  system: 'System theme',
  light: 'Light theme',
  dark: 'Dark theme',
}
const GLYPH: Record<ThemePreference, string> = { system: '◐', light: '☀', dark: '☾' }

export function readThemePreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored === 'light' || stored === 'dark' ? stored : 'system'
  } catch {
    return 'system' // storage blocked (private mode) — fall back to the OS
  }
}

export function applyThemePreference(pref: ThemePreference): void {
  const root = document.documentElement
  try {
    if (pref === 'system') {
      // No attribute = the prefers-color-scheme media query decides.
      delete root.dataset.theme
      localStorage.removeItem(STORAGE_KEY)
    } else {
      root.dataset.theme = pref
      localStorage.setItem(STORAGE_KEY, pref)
    }
  } catch {
    // storage blocked: still stamp the attribute so the choice works
    // for this page's lifetime.
    if (pref === 'system') delete root.dataset.theme
    else root.dataset.theme = pref
  }
}

export default function ThemeToggle() {
  const [pref, setPref] = useState<ThemePreference>(readThemePreference)
  const cycle = () => {
    const next = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length]
    applyThemePreference(next)
    setPref(next)
  }
  return (
    <button
      type="button"
      aria-label={LABEL[pref]}
      title={LABEL[pref]}
      onClick={cycle}
      className="rounded px-2 py-1 text-sm text-ink-muted transition-colors hover:bg-ink/10 hover:text-ink"
    >
      <span aria-hidden>{GLYPH[pref]}</span>
    </button>
  )
}
