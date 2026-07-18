import type { LabelHTMLAttributes } from 'react'

export function Label({ className = '', ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={`mb-1 block font-display text-sm font-medium text-ink-muted ${className}`}
      {...props}
    />
  )
}
