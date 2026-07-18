import type { ReactNode } from 'react'

/** Loading placeholders. Every composite renders exactly one role="status"
 * wrapper labeled "Loading" (no ellipsis — the release grep gate bans the
 * ellipsis form, so never spell it out here either). */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`skeleton-shimmer rounded bg-ink/10 ${className}`} />
}

function Status({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={className}>
      {children}
    </div>
  )
}

export function SkeletonCards({ count = 6 }: { count?: number }) {
  return (
    <Status className="grid gap-4 sm:grid-cols-2">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} data-skeleton-card className="rounded border border-hairline bg-surface p-6">
          <Skeleton className="mb-3 h-5 w-2/3" />
          <Skeleton className="mb-2 h-3 w-full" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ))}
    </Status>
  )
}

export function SkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <Status className="space-y-3">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded border border-hairline p-3">
          <Skeleton className="mb-2 h-4 w-1/3" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      ))}
    </Status>
  )
}

export function SkeletonDetail() {
  return (
    <Status className="mx-auto max-w-4xl px-4 py-8">
      <Skeleton className="mb-2 h-8 w-1/2" />
      <Skeleton className="mb-8 h-4 w-1/3" />
      <Skeleton className="mb-6 h-24 w-full" />
      <Skeleton className="mb-2 h-4 w-full" />
      <Skeleton className="mb-2 h-4 w-5/6" />
      <Skeleton className="h-4 w-2/3" />
    </Status>
  )
}

export function SkeletonShell() {
  return (
    <Status className="mx-auto max-w-4xl px-4 py-10">
      <Skeleton className="mb-6 h-6 w-40" />
      <Skeleton className="mb-3 h-4 w-full" />
      <Skeleton className="mb-3 h-4 w-5/6" />
      <Skeleton className="h-4 w-2/3" />
    </Status>
  )
}
