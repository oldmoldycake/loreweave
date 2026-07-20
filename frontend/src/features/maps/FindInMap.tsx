import { useEffect, useRef, useState } from 'react'
import { Input } from '../../components/ui'
import type { CanvasPin } from './mapData'

export function FindInMap({
  pins,
  onJump,
}: {
  pins: CanvasPin[]
  onJump(pinId: string): void
}) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === '/' && !(e.target as HTMLElement)?.closest('input, textarea, [contenteditable]')) {
        e.preventDefault()
        inputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const matches =
    query.trim().length >= 2
      ? pins.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8)
      : []

  return (
    <div className="absolute left-4 top-4 z-20 w-56">
      <Input
        ref={inputRef}
        placeholder="Find a pin…  ( / )"
        aria-label="Find a pin"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && matches[0]) {
            onJump(matches[0].id)
            setQuery('')
          }
          if (e.key === 'Escape') setQuery('')
        }}
      />
      {matches.length > 0 && (
        <ul className="mt-1 overflow-hidden rounded border border-hairline bg-surface shadow-lg">
          {matches.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                className="block w-full px-3 py-1.5 text-left text-sm text-ink hover:bg-primary/10"
                onClick={() => {
                  onJump(m.id)
                  setQuery('')
                  inputRef.current?.focus()
                }}
              >
                {m.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
