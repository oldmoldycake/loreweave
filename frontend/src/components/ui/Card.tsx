import type { ReactNode } from 'react'

export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`rounded border border-hairline bg-surface p-6 ${className}`}>
      {children}
    </div>
  )
}
