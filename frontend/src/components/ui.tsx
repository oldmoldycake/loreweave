import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  LabelHTMLAttributes,
  ReactNode,
} from 'react'

export function Button({
  className = '',
  variant = 'primary',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger'
}) {
  const styles = {
    primary: 'bg-primary text-on-accent hover:bg-primary-strong disabled:opacity-50',
    ghost: 'text-ink-muted hover:bg-ink/10 hover:text-ink',
    danger: 'text-danger hover:bg-danger/10',
  }[variant]
  return (
    <button
      className={`rounded px-3.5 py-2 font-display text-sm font-medium transition-colors disabled:cursor-not-allowed ${styles} ${className}`}
      {...props}
    />
  )
}

export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full rounded border border-hairline bg-ground px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none ${className}`}
      {...props}
    />
  )
}

export function Label({ className = '', ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={`mb-1 block font-display text-sm font-medium text-ink-muted ${className}`}
      {...props}
    />
  )
}

export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`rounded border border-hairline bg-surface p-6 ${className}`}>
      {children}
    </div>
  )
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null
  return <p className="text-sm text-danger">{children}</p>
}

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

/** Section header with the stitched thread rule. Renders an h2 so heading
 * semantics (and existing text queries in tests) are preserved. */
export function SectionRule({
  children,
  action,
}: {
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex items-center gap-3">
      <h2 className="shrink-0 font-display text-sm font-semibold tracking-wide text-ink-muted uppercase">
        {children}
      </h2>
      <span aria-hidden className="thread-rule h-px min-w-8 flex-1" />
      {action}
    </div>
  )
}

/** The signature: a stitched (dashed) entity-type-colored left edge —
 * border-image over a repeating gradient, NOT a solid bar. `color` is the
 * DB-driven type color (a CSS var() expression is also fine). */
export function Selvage({
  color,
  className = '',
  children,
}: {
  color: string
  className?: string
  children: ReactNode
}) {
  return (
    <div
      className={`border-l-[3px] pl-3 ${className}`}
      style={{
        borderImageSource: `repeating-linear-gradient(to bottom, ${color} 0, ${color} 7px, transparent 7px, transparent 12px)`,
        borderImageSlice: 1,
      }}
    >
      {children}
    </div>
  )
}
