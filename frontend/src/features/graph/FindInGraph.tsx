import { useEffect, useRef, useState } from 'react'
import { Card } from '../../components/ui'
import { IconSearch } from '@tabler/icons-react'
import type { RenderNode } from './graphData'

export function FindInGraph({ nodes, onPick }: { nodes: RenderNode[]; onPick: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const matches = query
    ? nodes
        .filter((n) => n.name.toLowerCase().includes(query.toLowerCase()))
        .slice(0, 8)
    : []

  const handlePick = (id: string) => {
    onPick(id)
    setQuery('')
  }

  const handleEnter = () => {
    if (matches.length > 0) {
      handlePick(matches[0].id)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handleEnter()
    } else if (e.key === 'Escape') {
      setQuery('')
      const input = e.currentTarget
      input.blur()
    }
  }

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Only focus if the event target is not an input or textarea
      if ((e.target as HTMLElement).tagName !== 'INPUT' && (e.target as HTMLElement).tagName !== 'TEXTAREA') {
        if (e.key === '/') {
          e.preventDefault()
          inputRef.current?.focus()
        }
      }
    }

    window.addEventListener('keydown', handleGlobalKeyDown)
    return () => window.removeEventListener('keydown', handleGlobalKeyDown)
  }, [])

  return (
    <div className="absolute top-4 left-4 z-10">
      <div className="relative w-64">
        <div className="relative">
          <IconSearch size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            placeholder="Type to find..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            aria-label="Find in graph"
            className="w-full rounded border bg-ground px-3 py-2 pl-10 text-sm text-ink placeholder:text-ink-faint focus:ring-1 focus:outline-none border-hairline focus:border-primary focus:ring-primary"
          />
        </div>

        {query && (
          <div className="absolute top-full left-0 right-0 mt-2 pop-in">
            <Card className="max-w-sm p-3">
              {matches.length > 0 ? (
                <div className="space-y-1">
                  {matches.map((node) => (
                    <button
                      key={node.id}
                      onClick={() => handlePick(node.id)}
                      className="w-full text-left px-3 py-2 rounded hover:bg-ink/5 transition-colors text-sm flex items-center justify-between"
                      aria-label={node.name}
                    >
                      <span className="font-medium">{node.name}</span>
                      <span className="text-ink-muted text-xs">{node.entityTypeId.charAt(0).toUpperCase()}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-sm text-ink-muted py-2">Not in view — try expanding, or browse Entities.</div>
              )}
            </Card>
          </div>
        )}
      </div>
    </div>
  )
}
