import type { ReactNode } from 'react'

export function ErrorText({ id, children }: { id?: string; children: ReactNode }) {
  if (!children) return null
  return (
    <p id={id} className="text-sm text-danger">
      {children}
    </p>
  )
}
