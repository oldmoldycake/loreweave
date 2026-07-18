import type { InputHTMLAttributes, Ref } from 'react'

export function Input({
  className = '',
  error = false,
  ref,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { error?: boolean; ref?: Ref<HTMLInputElement> }) {
  return (
    <input
      ref={ref}
      aria-invalid={error || undefined}
      className={`w-full rounded border bg-ground px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:ring-1 focus:outline-none ${
        error
          ? 'border-danger focus:border-danger focus:ring-danger'
          : 'border-hairline focus:border-primary focus:ring-primary'
      } ${className}`}
      {...props}
    />
  )
}
