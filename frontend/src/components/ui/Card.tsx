import type { ReactNode } from 'react'

export function Card({
  className = '',
  padding = 'md',
  children,
}: {
  className?: string
  padding?: 'md' | 'sm'
  children: ReactNode
}) {
  return (
    <div
      className={`rounded border border-hairline bg-surface ${padding === 'sm' ? 'p-3' : 'p-6'} ${className}`}
    >
      {children}
    </div>
  )
}
