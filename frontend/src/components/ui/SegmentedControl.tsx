import { Toggle } from '@base-ui/react/toggle'
import { ToggleGroup } from '@base-ui/react/toggle-group'

export function SegmentedControl({
  options,
  value,
  onValueChange,
  'aria-label': ariaLabel,
}: {
  options: { value: string; label: string }[]
  value: string
  onValueChange: (value: string) => void
  'aria-label': string
}) {
  return (
    <ToggleGroup
      aria-label={ariaLabel}
      value={[value]}
      onValueChange={(groupValue: string[]) => {
        if (groupValue.length > 0) onValueChange(groupValue[0])
      }}
      className="inline-flex overflow-hidden rounded border border-hairline"
    >
      {options.map((opt) => (
        <Toggle
          key={opt.value}
          value={opt.value}
          className="border-r border-hairline px-3 py-1.5 font-display text-xs font-medium text-ink-muted transition-colors last:border-r-0 hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary data-[pressed]:bg-primary/10 data-[pressed]:text-primary"
        >
          {opt.label}
        </Toggle>
      ))}
    </ToggleGroup>
  )
}
