import type { ReactNode } from 'react'

/** The tinted-panel block — Loom's canonical `bg-primary/10` carrier for
 * transient, contextual content that sits inline in a page (a batch-action
 * bar, a one-time reveal). Unlike `Card`, the tint reads as "primary,
 * temporary" rather than neutral chrome. The two sites this promotes from
 * (`BatchBar`, `InvitationsSection`) don't share an inner-copy convention, so
 * content styling stays with children — this only owns the shared chrome. */
export function Callout({
  className = '',
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return (
    <div className={`rounded border border-primary/40 bg-primary/10 p-3 ${className}`}>
      {children}
    </div>
  )
}
