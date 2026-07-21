import type { ReactNode } from 'react'
import type { IconComponent } from './Button'

/** The dashed "stitched" frame for an empty list/section — Loom's canonical
 * empty-state carrier. `icon` is decorative (rendered `aria-hidden`); the
 * copy is the accessible content. `action` is an optional slot for a
 * follow-up affordance (e.g. a `Button` to create the first item). */
export function EmptyState({
  icon: Icon,
  children,
  action,
  className = '',
}: {
  icon: IconComponent
  children: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={`rounded border border-dashed border-hairline px-6 py-10 text-center ${className}`}>
      <Icon size={28} aria-hidden className="mx-auto mb-2 text-ink-faint" />
      <p className="text-sm text-ink-muted">{children}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}
