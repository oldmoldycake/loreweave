import type { InputHTMLAttributes, Ref } from 'react'

export function Input({
  className = '',
  error = false,
  size = 'md',
  ref,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & {
  error?: boolean
  // `size` is repurposed for the compact/default variant below; the native
  // HTML `size` attribute (a column-width number) isn't supported here.
  size?: 'sm' | 'md'
  ref?: Ref<HTMLInputElement>
}) {
  const sizing = size === 'sm' ? 'px-2 py-1 text-sm' : 'w-full px-3 py-2 text-sm'
  return (
    <input
      ref={ref}
      aria-invalid={error || undefined}
      className={`rounded border bg-ground text-ink placeholder:text-ink-faint focus:ring-1 focus:outline-none ${sizing} ${
        error
          ? 'border-danger focus:border-danger focus:ring-danger'
          : 'border-hairline focus:border-primary focus:ring-primary'
      } ${className}`}
      {...props}
    />
  )
}
