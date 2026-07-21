import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, Checkbox } from '../../components/ui'
import { IconAdjustments } from '@tabler/icons-react'

/** Entity-type filter for the map viewer. Mirrors GraphFilters: a Filters
 * button carrying an active-count Badge that opens a Card popover of type
 * checkboxes — the map analog of the graph's filter chrome. The old naked
 * always-expanded chip row wrapped over the map art and collided with the
 * Add-pin control; this collapses it behind one button.
 *
 * Inclusion semantics preserved from the chip row: an empty `active` set
 * means "no filter" (all types shown, every box checked); a non-empty set
 * shows only its members. */
export function MapTypeFilter({
  types,
  active,
  onToggle,
}: {
  types: { id: string; name: string }[]
  active: Set<string>
  onToggle(id: string): void
}) {
  const [isOpen, setIsOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  // Close on any pointerdown outside the filter root (same idiom as
  // GraphFilters).
  useEffect(() => {
    if (!isOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setIsOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [isOpen])

  if (types.length === 0) return null

  // The count of selected types when filtering; 0 (badge hidden) when the
  // empty set leaves everything visible.
  const activeCount = active.size

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') setIsOpen(false)
  }

  return (
    <div ref={rootRef} className="absolute top-4 right-4 z-20" onKeyDown={handleKeyDown}>
      <div className="relative">
        <Button
          variant="ghost"
          size="md"
          icon={IconAdjustments}
          onClick={() => setIsOpen(!isOpen)}
          aria-label={activeCount > 0 ? `Filters (${activeCount} active)` : 'Filters'}
        >
          Filters
          {activeCount > 0 && (
            <Badge color="var(--color-primary)" className="ml-1">
              {activeCount}
            </Badge>
          )}
        </Button>

        {isOpen && (
          // Right-anchored (the button hugs the map's right edge), so the
          // popover opens down-and-leftward — otherwise a left-0 alignment
          // would push a min-w-64 panel off the right of the viewport.
          <div className="absolute top-full right-0 mt-2 pop-in" onClick={(e) => e.stopPropagation()}>
            <Card padding="sm" className="min-w-64">
              <div>
                <label className="text-xs font-display font-medium text-ink-muted mb-2 block">
                  Entity types
                </label>
                <div className="space-y-2">
                  {types.map((t) => (
                    <Checkbox
                      key={t.id}
                      label={t.name}
                      checked={active.size === 0 || active.has(t.id)}
                      onCheckedChange={() => onToggle(t.id)}
                    />
                  ))}
                </div>
              </div>
            </Card>
          </div>
        )}
      </div>
    </div>
  )
}
