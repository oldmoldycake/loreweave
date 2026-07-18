import { useRef, useState } from 'react'
import { Badge, Button, Card, Checkbox, Select } from '../../components/ui'
import { IconAdjustments } from '@tabler/icons-react'
import type { EntityTypeOut, RelationshipTypeOut } from '../../api/generated/types.gen'

export function GraphFilters({
  mode,
  depth,
  setDepth,
  relTypes,
  activeKeys,
  toggleRelType,
  entityTypes,
  hiddenEntityTypes,
  toggleEntityType,
}: {
  mode: 'overview' | 'root'
  depth: number
  setDepth(d: number): void
  relTypes: RelationshipTypeOut[]
  activeKeys: Set<string> | null
  toggleRelType(key: string): void
  entityTypes: EntityTypeOut[]
  hiddenEntityTypes: Set<string>
  toggleEntityType(id: string): void
}) {
  const [isOpen, setIsOpen] = useState(false)
  const popoverRef = useRef<HTMLDivElement>(null)

  // Calculate active filter count
  const activeCount =
    (activeKeys !== null ? 1 : 0) +
    (hiddenEntityTypes.size > 0 ? 1 : 0) +
    (mode === 'root' && depth !== 1 ? 1 : 0)

  // Handle outside click
  const handleClickOutside = (e: React.MouseEvent) => {
    if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
      setIsOpen(false)
    }
  }

  // Handle Escape key
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setIsOpen(false)
    }
  }

  return (
    <div
      className="absolute top-4 right-4 z-10"
      onClick={handleClickOutside}
      onKeyDown={handleKeyDown}
    >
      <div className="relative">
        {/* Filters button with badge */}
        <Button
          variant="ghost"
          size="md"
          icon={IconAdjustments}
          onClick={() => setIsOpen(!isOpen)}
          aria-label="Filters"
        >
          Filters
          {activeCount > 0 && (
            <Badge color="#3e5ba9" className="ml-1">
              {activeCount}
            </Badge>
          )}
        </Button>

        {/* Popover */}
        {isOpen && (
          <div
            ref={popoverRef}
            className="absolute top-full left-0 mt-2 pop-in"
            onClick={(e) => e.stopPropagation()}
          >
            <Card padding="sm" className="min-w-64">
              <div className="space-y-4">
                {/* Depth Select - only in root mode */}
                {mode === 'root' && (
                  <div>
                    <label className="text-xs font-display font-medium text-ink-muted mb-2 block">
                      Depth
                    </label>
                    <Select
                      size="sm"
                      value={depth.toString()}
                      onValueChange={(v) => setDepth(parseInt(v, 10))}
                      items={[
                        { value: '1', label: '1' },
                        { value: '2', label: '2' },
                        { value: '3', label: '3' },
                      ]}
                      placeholder="Depth"
                    />
                  </div>
                )}

                {/* Relationship types */}
                <div>
                  <label className="text-xs font-display font-medium text-ink-muted mb-2 block">
                    Relationship types
                  </label>
                  <div className="space-y-2">
                    {relTypes.length > 0 ? (
                      relTypes.map((rel) => (
                        <Checkbox
                          key={rel.id}
                          label={rel.forward_label}
                          checked={activeKeys === null || activeKeys.has(rel.key)}
                          onCheckedChange={() => toggleRelType(rel.key)}
                        />
                      ))
                    ) : (
                      <p className="text-xs text-ink-muted">No relationship types</p>
                    )}
                  </div>
                </div>

                {/* Entity types */}
                <div>
                  <label className="text-xs font-display font-medium text-ink-muted mb-2 block">
                    Entity types
                  </label>
                  <div className="space-y-2">
                    {entityTypes.length > 0 ? (
                      entityTypes.map((type) => (
                        <Checkbox
                          key={type.id}
                          label={type.name}
                          checked={!hiddenEntityTypes.has(type.id)}
                          onCheckedChange={() => toggleEntityType(type.id)}
                        />
                      ))
                    ) : (
                      <p className="text-xs text-ink-muted">No entity types</p>
                    )}
                  </div>
                </div>
              </div>
            </Card>
          </div>
        )}
      </div>
    </div>
  )
}
