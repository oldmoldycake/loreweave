import { Input } from './Input'
import { TYPE_COLOR_PALETTE } from './palette'

export function ColorSwatchPicker({
  value,
  onChange,
  id,
}: {
  value: string
  onChange: (hex: string) => void
  id?: string
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {TYPE_COLOR_PALETTE.map((hex) => {
        const active = value.toLowerCase() === hex
        return (
          <button
            key={hex}
            type="button"
            aria-label={`Use color ${hex}`}
            aria-pressed={active}
            onClick={() => onChange(hex)}
            style={{ backgroundColor: hex }}
            className={`size-6 rounded-full border transition-shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              active ? 'border-ink ring-2 ring-primary ring-offset-2 ring-offset-surface' : 'border-hairline'
            }`}
          />
        )
      })}
      <Input
        id={id}
        aria-label="Custom hex color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-28 font-mono text-xs"
      />
    </div>
  )
}
