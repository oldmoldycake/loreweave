import type { TimelineEntityItem, TimelineRelationshipItem } from '../../api/generated/types.gen'

export type Zoom = 'century' | 'decade' | 'year'

export type TimelineItem =
  | { kind: 'entity'; entity: TimelineEntityItem }
  | { kind: 'relationship'; rel: TimelineRelationshipItem }

function datedOf(item: TimelineItem) {
  return item.kind === 'entity' ? item.entity : item.rel
}

export const UNDATED_LABEL = 'Undated'

/** Mirrors backend start_sort_key: (nulls_last, year, month-or-0, day-or-0).
 * Undated items (null year) sort after every dated one; missing month/day
 * sort as the earliest moment of their period. The ONE client-side ordering
 * seam v1.5 swaps for calendar-aware conversion — all sort/group key
 * extraction routes through this single function. */
export function sortKey(item: TimelineItem): [number, number, number, number] {
  const d = datedOf(item)
  if (d.start_year == null) return [1, 0, 0, 0]
  return [0, d.start_year, d.start_month ?? 0, d.start_day ?? 0]
}

export function mergeItems(
  entities: TimelineEntityItem[],
  relationships: TimelineRelationshipItem[],
): TimelineItem[] {
  const items: TimelineItem[] = [
    ...entities.map((entity) => ({ kind: 'entity' as const, entity })),
    ...relationships.map((rel) => ({ kind: 'relationship' as const, rel })),
  ]
  return items.sort((a, b) => {
    const ka = sortKey(a)
    const kb = sortKey(b)
    for (let i = 0; i < 4; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i]
    return 0
  })
}

export function eraLabel(year: number, zoom: Zoom): string {
  if (zoom === 'year') return `Year ${year}`
  const span = zoom === 'century' ? 100 : 10
  const start = Math.floor(year / span) * span // floor-division: negative-safe
  return zoom === 'century' ? `${start}–${start + span - 1}` : `${start}s`
}

export function groupByEra(
  items: TimelineItem[],
  zoom: Zoom,
): { label: string; items: TimelineItem[] }[] {
  const groups: { label: string; items: TimelineItem[] }[] = []
  for (const item of items) {
    const [nullsLast, year] = sortKey(item)
    const label = nullsLast ? UNDATED_LABEL : eraLabel(year, zoom)
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(item)
    else groups.push({ label, items: [item] })
  }
  return groups
}
