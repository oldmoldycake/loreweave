import { useEffect, useRef, useState } from 'react'
import { Card, Input } from '../../components/ui'
import { IconSearch } from '@tabler/icons-react'

/** Type-to-find over everything on the map — pins, regions, paths and labels —
 * at parity with FindInGraph: a leading search icon, a Card dropdown of matches
 * with a per-row type-color dot, an empty-state line when nothing matches, and
 * focus-visible rings on each row. The `/` shortcut lives in a kbd hint at the
 * trailing edge rather than in the placeholder. Keeps the map's 2-character
 * match threshold. */
export function FindInMap({
  features,
  onJump,
}: {
  /** `dates` tells apart the borders a place had at different times. */
  features: { id: string; name: string; color: string; dates?: string }[]
  onJump(featureId: string): void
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

  const trimmed = query.trim()
  const hasQuery = trimmed.length >= 2
  const matches = hasQuery
    ? features.filter((f) => f.name.toLowerCase().includes(trimmed.toLowerCase())).slice(0, 8)
    : []

  const handleJump = (id: string) => {
    onJump(id)
    setQuery('')
  }

  return (
    <div className="absolute top-4 left-4 z-20">
      <div className="relative w-64">
        <div className="relative">
          <IconSearch
            size={18}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none"
          />
          <Input
            ref={inputRef}
            type="text"
            placeholder="Find a feature…"
            aria-label="Find a feature"
            value={query}
            className="pl-10 pr-9"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matches[0]) handleJump(matches[0].id)
              if (e.key === 'Escape') setQuery('')
            }}
          />
          {query === '' && (
            <kbd
              aria-hidden
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded border border-hairline px-1 text-xs text-ink-faint pointer-events-none"
            >
              /
            </kbd>
          )}
        </div>

        {hasQuery && (
          <div className="absolute top-full left-0 right-0 mt-2 pop-in">
            <Card padding="sm">
              {matches.length > 0 ? (
                <div className="space-y-1">
                  {matches.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        handleJump(m.id)
                        inputRef.current?.focus()
                      }}
                      className="w-full text-left px-3 py-2 rounded hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-colors text-sm flex items-center justify-between"
                      aria-label={m.dates ? `${m.name}, ${m.dates}` : m.name}
                    >
                      <span className="min-w-0">
                        <span className="font-medium">{m.name}</span>
                        {m.dates && <span className="block text-xs text-ink-muted">{m.dates}</span>}
                      </span>
                      <span
                        aria-hidden
                        className="inline-block size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: m.color }}
                      />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-sm text-ink-muted py-2">No features by that name.</div>
              )}
            </Card>
          </div>
        )}
      </div>
    </div>
  )
}
