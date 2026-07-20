import type { ReactNode } from 'react'
import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import { IconCheck } from '@tabler/icons-react'

const BOX =
  'flex size-4 shrink-0 items-center justify-center rounded border border-hairline bg-ground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary data-[checked]:border-primary data-[checked]:bg-primary'

export function Checkbox({
  checked,
  onCheckedChange,
  label,
  'aria-label': ariaLabel,
  disabled = false,
  className = '',
  title,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  label?: ReactNode
  'aria-label'?: string
  disabled?: boolean
  className?: string
  /** Native hover tooltip on the label row — for a short clarification that
   * doesn't fit in the visible label text (e.g. create-only enforcement). */
  title?: string
}) {
  const box = (
    <BaseCheckbox.Root
      checked={checked}
      onCheckedChange={(value) => onCheckedChange(value)}
      disabled={disabled}
      aria-label={ariaLabel}
      className={label ? BOX : `${BOX} ${className}`}
    >
      <BaseCheckbox.Indicator className="text-on-accent">
        <IconCheck size={12} aria-hidden />
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  )
  if (!label) return box
  return (
    <label
      title={title}
      className={`flex cursor-pointer items-center gap-2 text-sm text-ink-muted has-disabled:cursor-not-allowed has-disabled:opacity-50 ${className}`}
    >
      {box}
      {label}
    </label>
  )
}
