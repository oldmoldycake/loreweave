import type { TimelineEntityItem, TimelineRelationshipItem } from '../../api/generated/types.gen'
import { type CalendarDef, startSortKey } from '../calendars/engine'

export type Zoom = 'era' | 'century' | 'decade' | 'year'

export type TimelineItem =
  | { kind: 'entity'; entity: TimelineEntityItem }
  | { kind: 'relationship'; rel: TimelineRelationshipItem }

function datedOf(item: TimelineItem) {
  return item.kind === 'entity' ? item.entity : item.rel
}

export const UNDATED_LABEL = 'Undated'

/** The ONE client-side ordering seam: engine.startSortKey — (nulls_last,
 * earliest_world_day, month or 0, day or 0). Undated items (and era-less
 * strays) sort after every dated one; a stale era id degrades to undated
 * rather than throwing mid-render. */
export function sortKey(
  item: TimelineItem, cal: CalendarDef,
): [number, number, number, number] {
  const d = datedOf(item)
  try {
    return startSortKey(cal, d.start_era_id, d.start_year, d.start_month, d.start_day)
  } catch {
    return [1, 0, 0, 0]
  }
}

export function mergeItems(
  entities: TimelineEntityItem[],
  relationships: TimelineRelationshipItem[],
  cal: CalendarDef,
): TimelineItem[] {
  const items: TimelineItem[] = [
    ...entities.map((entity) => ({ kind: 'entity' as const, entity })),
    ...relationships.map((rel) => ({ kind: 'relationship' as const, rel })),
  ]
  return items.sort((a, b) => {
    const ka = sortKey(a, cal)
    const kb = sortKey(b, cal)
    for (let i = 0; i < 4; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i]
    return 0
  })
}

/** "Third Age" / "TA 500s" / "TA 510s" / "TA 512" — era-relative years on
 * the active calendar. Backward eras group fine: items arrive in world-day
 * order and groups are consecutive runs, so descending year labels
 * (BE 20s, BE 10s, …) come out in correct temporal order. */
function groupLabel(
  cal: CalendarDef, eraId: string | null | undefined,
  year: number, zoom: Zoom,
): string {
  const era = cal.eras.find((e) => e.id === eraId)
  if (!era) return String(year) // stale id — plain numeric fallback
  if (zoom === 'era') return era.name
  if (zoom === 'year') return `${era.abbreviation} ${year}`
  const span = zoom === 'century' ? 100 : 10
  const start = Math.floor(year / span) * span
  return `${era.abbreviation} ${start}s`
}

export function groupByEra(
  items: TimelineItem[],
  zoom: Zoom,
  cal: CalendarDef,
): { label: string; items: TimelineItem[] }[] {
  const groups: { label: string; items: TimelineItem[] }[] = []
  for (const item of items) {
    const d = datedOf(item)
    const [nullsLast] = sortKey(item, cal)
    const label = nullsLast
      ? UNDATED_LABEL
      : groupLabel(cal, d.start_era_id, d.start_year!, zoom)
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(item)
    else groups.push({ label, items: [item] })
  }
  return groups
}
