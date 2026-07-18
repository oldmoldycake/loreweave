import type { ReactNode } from 'react'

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
