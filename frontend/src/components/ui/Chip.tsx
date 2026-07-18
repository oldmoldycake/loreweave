import type { ReactNode } from 'react'

/** Unified pill for filters and tags. With `onClick` it's a toggle button
 * (aria-pressed); without, a read-only span. `color` is a DB-driven
 * entity-type color; wash math mirrors Badge (see Badge.tsx contrast note). */
export function Chip({
  selected = false,
  onClick,
  color,
  className = '',
  children,
}: {
  selected?: boolean
  onClick?: () => void
  color?: string
  className?: string
  children: ReactNode
}) {
  const base = 'inline-flex items-center rounded-full border px-2.5 py-0.5 font-display text-xs font-medium transition-colors'
  const tone = selected
    ? color
      ? 'border-transparent'
      : 'border-primary/40 bg-primary/10 text-primary'
    : 'border-hairline text-ink-muted'
  const style =
    selected && color
      ? {
          backgroundColor: `color-mix(in oklab, ${color} 16%, var(--color-surface))`,
          color: `color-mix(in oklab, ${color} 30%, var(--color-ink))`,
        }
      : undefined
  if (!onClick) {
    return (
      <span className={`${base} ${tone} ${className}`} style={style}>
        {children}
      </span>
    )
  }
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      style={style}
      className={`${base} ${tone} cursor-pointer hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${className}`}
    >
      {children}
    </button>
  )
}
