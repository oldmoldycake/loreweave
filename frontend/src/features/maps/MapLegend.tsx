/** Read-only legend for a published map: what each colour means, and nothing
 * more. The private surface uses the sidebar's GroupTree, which also toggles
 * visibility and edits groups — neither of which a visitor can do, so this is a
 * separate 30-line component rather than a mode of that one. The page places it
 * along the bottom edge, together with the year bar. */

export function MapLegend({
  groups,
  groupIdsOnMap,
}: {
  groups: { id: string; name: string; color: string | null; fill: 'band' | 'flat' | 'none' }[]
  groupIdsOnMap: Set<string>
}) {
  const shown = groups.filter((g) => groupIdsOnMap.has(g.id))
  if (shown.length === 0) return null
  return (
    <div className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-hairline bg-surface/90 px-3 py-1.5 text-xs shadow-md backdrop-blur">
      {shown.map((group) => (
        <span key={group.id} className="flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-sm"
            style={{ backgroundColor: group.color ?? 'var(--color-ink-faint)' }}
            aria-hidden
          />
          <span className="text-ink">{group.name}</span>
        </span>
      ))}
    </div>
  )
}
