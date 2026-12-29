import { Slider as BaseSlider } from '@base-ui/react/slider'

export function Slider({
  value,
  onValueChange,
  min,
  max,
  valueText,
  marks = [],
  className = '',
  'aria-label': ariaLabel,
}: {
  value: number
  onValueChange: (value: number) => void
  min: number
  max: number
  /** What the value means, for screen readers ("SW 743" rather than 1286). */
  valueText: string
  /** Values worth stopping at, drawn as ticks on the track. */
  marks?: number[]
  className?: string
  'aria-label': string
}) {
  return (
    <BaseSlider.Root
      value={value}
      min={min}
      max={max}
      onValueChange={(next) => onValueChange(next)}
      className={className}
    >
      <BaseSlider.Control className="flex w-full cursor-pointer touch-none items-center py-2 select-none">
        <BaseSlider.Track className="relative h-1 w-full rounded-full bg-hairline">
          {marks.map((mark) => (
            <span
              key={mark}
              aria-hidden
              data-mark={mark}
              className="absolute top-1/2 h-2.5 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink-faint"
              style={{ left: `${((mark - min) / (max - min)) * 100}%` }}
            />
          ))}
          <BaseSlider.Thumb
            aria-label={ariaLabel}
            getAriaValueText={() => valueText}
            className="size-4 rounded-full border-2 border-surface bg-primary shadow has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
          />
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  )
}
