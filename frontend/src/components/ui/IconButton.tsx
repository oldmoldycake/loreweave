import type { ButtonHTMLAttributes } from 'react'
import type { IconComponent } from './Button'
import { LoomTooltip } from './Tooltip'

export function IconButton({
  label,
  icon: Icon,
  variant = 'ghost',
  size = 'md',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  icon: IconComponent
  variant?: 'ghost' | 'danger' | 'ghost-danger'
  size?: 'sm' | 'md'
}) {
  const tone = {
    ghost: 'text-ink-muted hover:bg-ink/10 hover:text-ink',
    danger: 'text-danger hover:bg-danger/10',
    // Rest-neutral, danger on hover — never emulate via className overrides
    // on ghost (both hover:text-* utilities would collide).
    'ghost-danger': 'text-ink-muted hover:bg-danger/10 hover:text-danger',
  }[variant]
  const box = size === 'sm' ? 'size-7' : 'size-9'
  return (
    <LoomTooltip text={label}>
      <button
        type="button"
        aria-label={label}
        className={`inline-flex items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 ${box} ${tone} ${className}`}
        {...props}
      >
        <Icon size={size === 'sm' ? 14 : 18} aria-hidden />
      </button>
    </LoomTooltip>
  )
}
