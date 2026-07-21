import type { ReactNode } from 'react'
import { IconX } from '@tabler/icons-react'

/** Shared class recipe for pill-shaped `<Link>`/`<a>` elements (e.g. backlink
 * lists) that want Chip's rounded-pill look without being a `<Chip>` itself —
 * Chip only ever renders a span/button, never a real anchor. Kept here
 * (rather than duplicated per call site) so the authed and public pages stay
 * visually identical, and includes the focus-visible ring Chip's own
 * interactive variants get. */
export const chipLinkClass =
  'rounded-full border border-hairline px-2 py-0.5 text-sm text-primary hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

/** Unified pill for filters and tags. With `onClick` it's a toggle button
 * (aria-pressed); without, a read-only span. `color` is a DB-driven
 * entity-type color; wash math mirrors Badge (see Badge.tsx contrast note).
 * `disabled` only applies to the button variant (e.g. while a toggle's
 * mutation is in flight) — the read-only span ignores it.
 * `onRemove` adds a built-in ✕ affordance for removable tag/pick chips: a
 * real focusable button, disabled together with the chip, whose click can
 * never trigger the chip's own `onClick` (or an ancestor's). Its accessible
 * name defaults to `Remove ${children}` when `children` is plain text —
 * pass `removeLabel` to override (e.g. when `children` isn't a string).
 * When both `onClick` and `onRemove` are given, `<button>` cannot nest
 * inside `<button>` (invalid DOM / React hydration error), so the pill
 * renders as a non-interactive `<span>` holding two sibling buttons: the
 * label (clickable) and the remove ✕, each independently focusable. */
export function Chip({
  selected = false,
  onClick,
  color,
  disabled,
  onRemove,
  removeLabel,
  className = '',
  children,
}: {
  selected?: boolean
  onClick?: () => void
  color?: string
  disabled?: boolean
  onRemove?: () => void
  removeLabel?: string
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
  const removeButton = onRemove ? (
    <button
      type="button"
      aria-label={removeLabel ?? (typeof children === 'string' ? `Remove ${children}` : 'Remove')}
      disabled={disabled}
      onClick={onRemove}
      className="ml-1 inline-flex items-center justify-center rounded-full transition-opacity hover:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:pointer-events-none"
    >
      <IconX size={12} aria-hidden />
    </button>
  ) : null
  if (onClick && onRemove) {
    // A <button> can't contain another <button> (invalid DOM / React
    // hydration error), so the pill becomes a non-interactive span holding
    // two sibling buttons — label and remove — each independently focusable.
    return (
      <span className={`${base} ${tone} ${className}`} style={style}>
        <button
          type="button"
          aria-pressed={selected}
          onClick={onClick}
          disabled={disabled}
          className="inline-flex items-center rounded-full cursor-pointer hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:pointer-events-none"
        >
          {children}
        </button>
        {removeButton}
      </span>
    )
  }
  if (!onClick) {
    return (
      <span className={`${base} ${tone} ${className}`} style={style}>
        {children}
        {removeButton}
      </span>
    )
  }
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      disabled={disabled}
      style={style}
      className={`${base} ${tone} cursor-pointer hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:pointer-events-none ${className}`}
    >
      {children}
      {removeButton}
    </button>
  )
}
