import type { ButtonHTMLAttributes, ComponentType, ReactNode } from 'react'
import { Link } from 'react-router'

export type IconComponent = ComponentType<{
  size?: number | string
  'aria-hidden'?: boolean | 'true'
  className?: string
}>

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-solid'
export type ButtonSize = 'sm' | 'md'

export function buttonClasses(variant: ButtonVariant, size: ButtonSize): string {
  const styles = {
    primary: 'bg-primary text-on-accent hover:bg-primary-strong disabled:opacity-50',
    secondary: 'text-ink border border-hairline hover:border-primary/50',
    ghost: 'text-ink-muted hover:bg-ink/10 hover:text-ink',
    danger: 'text-danger hover:bg-danger/10',
    'danger-solid': 'bg-danger text-on-accent hover:bg-danger/90 disabled:opacity-50',
  }[variant]
  const sizes = {
    md: 'px-3.5 py-2 text-sm',
    sm: 'px-2.5 py-1.5 text-xs',
  }[size]
  return `inline-flex items-center justify-center gap-1.5 rounded font-display font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed ${styles} ${sizes}`
}

export function Button({
  className = '',
  variant = 'primary',
  size = 'md',
  icon: Icon,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: IconComponent
}) {
  return (
    <button className={`${buttonClasses(variant, size)} ${className}`} {...props}>
      {Icon && <Icon size={16} aria-hidden />}
      {children}
    </button>
  )
}

export function LinkButton({
  to,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  className = '',
  children,
}: {
  to: string
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: IconComponent
  className?: string
  children: ReactNode
}) {
  return (
    <Link to={to} className={`${buttonClasses(variant, size)} ${className}`}>
      {Icon && <Icon size={16} aria-hidden />}
      {children}
    </Link>
  )
}
