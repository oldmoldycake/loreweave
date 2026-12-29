import { Select as BaseSelect } from '@base-ui/react/select'
import { IconCheck, IconSelector } from '@tabler/icons-react'

export function Select({
  items,
  value,
  onValueChange,
  placeholder = 'Select…',
  id,
  'aria-label': ariaLabel,
  size = 'md',
  disabled = false,
  error = false,
  className = '',
}: {
  items: { value: string; label: string }[]
  value: string | null
  onValueChange: (value: string) => void
  placeholder?: string
  id?: string
  'aria-label'?: string
  size?: 'sm' | 'md'
  disabled?: boolean
  error?: boolean
  className?: string
}) {
  const sizing = size === 'sm' ? 'px-2 py-1 text-sm' : 'w-full px-3 py-2 text-sm'
  // Base UI counts '' as nothing chosen and shows the placeholder, but here it's
  // a choice like any other ("Ungrouped", "any"), so show what it's called.
  const emptyChoice = value === '' ? items.find((item) => item.value === '')?.label : undefined
  return (
    <BaseSelect.Root
      items={items}
      value={value}
      onValueChange={(val) => {
        if (val !== null) onValueChange(val)
      }}
      disabled={disabled}
    >
      <BaseSelect.Trigger
        id={id}
        aria-label={ariaLabel}
        aria-invalid={error || undefined}
        className={`flex items-center justify-between gap-2 rounded border bg-ground text-left text-ink transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 ${sizing} ${
          error ? 'border-danger' : 'border-hairline'
        } ${className}`}
      >
        <BaseSelect.Value placeholder={emptyChoice ?? placeholder} />
        <BaseSelect.Icon className="text-ink-faint">
          <IconSelector size={16} aria-hidden />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={4} className="z-50 outline-none">
          <BaseSelect.Popup className="max-h-72 overflow-y-auto rounded border border-hairline bg-surface py-1 shadow-lg transition-[opacity,transform] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none">
            <BaseSelect.List>
              {items.map((item) => (
                <BaseSelect.Item
                  key={item.value}
                  value={item.value}
                  className="flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-sm text-ink outline-none select-none data-[highlighted]:bg-primary/10 data-[highlighted]:text-primary"
                >
                  <BaseSelect.ItemText>{item.label}</BaseSelect.ItemText>
                  <BaseSelect.ItemIndicator className="text-primary">
                    <IconCheck size={14} aria-hidden />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  )
}
