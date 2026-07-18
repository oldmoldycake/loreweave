import type { ReactNode } from 'react'

/** Entity-type-colored pill. `color` is the DB-driven type color; text and
 * wash are mixed toward the theme's ink/surface so both themes stay legible
 * without per-theme branching.
 *
 * Contrast guarantee (WCAG AA, 4.5:1 — badge text is 12px, no large-text
 * exemption): at 30% color / 70% ink the text-vs-wash ratio is >= 4.54:1 for
 * EVERY sRGB `color` in BOTH themes (global worst: #ffffff on light linen),
 * and >= 5.37:1 across the 8 seeded entity-type colors. Verified numerically
 * with a Node script replicating CSS oklab interpolation (Ottosson reference
 * matrices) + WCAG relative luminance, brute-forcing the full sRGB gamut
 * (step-4 grid plus exhaustive near-white/near-black corners) — see
 * task-1-report.md "Fix report". Do not raise 30% without re-running that
 * check: 32% already fails near-white inputs on light (4.37:1).
 * Verify with: frontend/scripts/check-badge-contrast.mjs */
export function Badge({
  color,
  children,
  className = '',
}: {
  color: string
  children: ReactNode
  className?: string
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 font-display text-xs font-medium ${className}`}
      style={{
        backgroundColor: `color-mix(in oklab, ${color} 16%, var(--color-surface))`,
        color: `color-mix(in oklab, ${color} 30%, var(--color-ink))`,
      }}
    >
      {children}
    </span>
  )
}
