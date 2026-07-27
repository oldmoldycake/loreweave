/** One right-hand column: tools, the selection inspector, and the group tree
 * (spec decision 5). Chosen over a left rail plus a right panel (two edges to do
 * one column's job) and over a floating bottom pill (release B's date scrubber
 * claims the bottom edge, and a region's properties do not fit a popover
 * anchored to a polygon centroid).
 *
 * Editor-only — the page decides that — and absent below the sidebar
 * breakpoint: touch VIEWING works, touch editing is an explicit non-goal.
 * MapTypeFilter deliberately stays a floating overlay for every role. */

import { useEffect, useState, type ReactNode } from 'react'
import {
  IconChevronLeft,
  IconChevronRight,
  IconLetterT,
  IconMapPin,
  IconPointer,
  IconPolygon,
  IconWaveSine,
} from '@tabler/icons-react'
import type { MapTool } from './MapCanvas'
import { GroupTree, type SidebarGroup } from './GroupTree'

export const SIDEBAR_COLLAPSED_KEY = 'loreweave.mapSidebar.collapsed'

/** Anything that owns the keyboard. Base UI portals its listboxes and dialogs
 * onto document.body as divs with ARIA roles — none of them are native form
 * controls, so a tag-name selector misses every one and a single letter both
 * kills the component's own typeahead and switches tools behind the overlay. */
export const KEYBOARD_OWNERS = [
  'input',
  'textarea',
  'select',
  '[contenteditable]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="option"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="menuitem"]',
].join(', ')

export const MAP_TOOLS = [
  { tool: 'select', key: 'v', label: 'Select', Icon: IconPointer },
  { tool: 'pin', key: 'p', label: 'Pin', Icon: IconMapPin },
  { tool: 'region', key: 'r', label: 'Region', Icon: IconPolygon },
  { tool: 'path', key: 'l', label: 'Line', Icon: IconWaveSine },
  { tool: 'label', key: 't', label: 'Text', Icon: IconLetterT },
] as const satisfies readonly { tool: MapTool; key: string; label: string; Icon: unknown }[]

export function MapSidebar({
  worldId,
  mapId,
  tool,
  onToolChange,
  groups,
  groupIdsOnMap,
  ungroupedCount,
  hiddenGroupIds,
  onToggleGroup,
  inspector,
}: {
  worldId: string
  mapId: string
  tool: MapTool
  onToolChange(tool: MapTool): void
  groups: SidebarGroup[]
  groupIdsOnMap: Set<string>
  ungroupedCount: number
  hiddenGroupIds: Set<string>
  onToggleGroup(groupId: string): void
  inspector?: ReactNode
}) {
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true',
  )

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // instanceof, not a bare cast: a keydown dispatched on `window` has a
      // target with no `closest` at all, and calling it would throw.
      const el = e.target
      if (el instanceof HTMLElement && el.closest(KEYBOARD_OWNERS))
        return // naming a region, or picking from a dropdown, must not switch tools
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const match = MAP_TOOLS.find((t) => t.key === e.key.toLowerCase())
      if (!match) return
      e.preventDefault()
      onToolChange(match.tool)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onToolChange])

  function toggleCollapsed() {
    setCollapsed((prev) => {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(!prev))
      return !prev
    })
  }

  return (
    <aside
      aria-label="Map tools"
      className={`absolute right-0 top-0 z-30 hidden h-full flex-col gap-3 border-l border-hairline bg-surface/95 p-2 backdrop-blur lg:flex ${
        collapsed ? 'w-11' : 'w-64'
      }`}
    >
      <div className={`flex ${collapsed ? 'flex-col items-center' : 'items-center'} gap-1`}>
        {MAP_TOOLS.map(({ tool: value, key, label, Icon }) => (
          <button
            key={value}
            type="button"
            aria-label={`${label} (${key.toUpperCase()})`}
            aria-pressed={tool === value}
            title={`${label} (${key.toUpperCase()})`}
            onClick={() => onToolChange(value)}
            className={`grid h-8 w-8 shrink-0 place-items-center rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              tool === value ? 'bg-primary text-on-accent' : 'text-ink-muted hover:bg-primary/10'
            }`}
          >
            <Icon size={17} aria-hidden />
          </button>
        ))}
      </div>
      <button
        type="button"
        aria-label={collapsed ? 'Expand map tools' : 'Collapse map tools'}
        onClick={toggleCollapsed}
        className="grid h-7 w-7 shrink-0 place-items-center self-end rounded text-ink-faint hover:bg-primary/10 hover:text-ink"
      >
        {collapsed ? (
          <IconChevronLeft size={15} aria-hidden />
        ) : (
          <IconChevronRight size={15} aria-hidden />
        )}
      </button>
      {!collapsed && (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
          {inspector && (
            <section aria-label="Selected feature">
              <h2 className="mb-1 font-display text-[10px] font-bold uppercase tracking-widest text-ink-faint">
                Selected
              </h2>
              {inspector}
            </section>
          )}
          <section aria-label="Feature groups">
            <h2 className="mb-1 font-display text-[10px] font-bold uppercase tracking-widest text-ink-faint">
              Groups
            </h2>
            <GroupTree
              worldId={worldId}
              mapId={mapId}
              groups={groups}
              groupIdsOnMap={groupIdsOnMap}
              ungroupedCount={ungroupedCount}
              hiddenGroupIds={hiddenGroupIds}
              onToggleGroup={onToggleGroup}
            />
          </section>
        </div>
      )}
    </aside>
  )
}
