import type { TextareaHTMLAttributes } from 'react'

export function Textarea({
  className = '',
  error = false,
  tone = 'default',
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  error?: boolean
  tone?: 'default' | 'note'
}) {
  const border = error
    ? 'border-danger focus:border-danger focus:ring-danger'
    : tone === 'note'
      ? 'border-note/50 bg-note-wash focus:border-note focus:ring-note'
      : 'border-hairline bg-ground focus:border-primary focus:ring-primary'
  return (
    <textarea
      aria-invalid={error || undefined}
      className={`w-full rounded border px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:ring-1 focus:outline-none ${border} ${className}`}
      {...props}
    />
  )
}
