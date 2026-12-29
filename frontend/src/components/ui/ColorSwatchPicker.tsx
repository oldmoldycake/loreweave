import { useState } from 'react'
import { Input } from './Input'
import { TYPE_COLOR_PALETTE } from './palette'

/** An empty `value` means no colour is set: no swatch is marked, and there's no
 * hex code to show. */
export function ColorSwatchPicker({
  value,
  onChange,
  id,
}: {
  value: string
  onChange: (hex: string) => void
  id?: string
}) {
  // Reveal the raw hex field only when asked for — or up front when the current
  // value isn't one of the curated hues, so existing custom colors stay editable.
  const isPaletteColor = TYPE_COLOR_PALETTE.includes(value.toLowerCase())
  const [showCustom, setShowCustom] = useState(value !== '' && !isPaletteColor)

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
      {showCustom ? (
        <Input
          id={id}
          aria-label="Custom hex color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-28 font-mono text-xs"
        />
      ) : (
        <button
          type="button"
          onClick={() => setShowCustom(true)}
          className="rounded border border-hairline px-2 py-1 text-xs text-ink-muted transition-colors hover:border-primary/50 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          Custom…
        </button>
      )}
    </div>
  )
}
