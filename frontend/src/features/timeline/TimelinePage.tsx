import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import {
  getTimelineOptions,
  listEntityTypesOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Badge, ErrorText, SectionRule } from '../../components/ui'
import type { CalendarDef } from '../calendars/engine'
import { useActiveCalendar } from '../calendars/useCalendars'
import { fmtRange } from '../dates/dates'
import {
  groupByEra,
  mergeItems,
  type TimelineItem,
  type Zoom,
} from './timelineGroups'

const ZOOMS: Zoom[] = ['era', 'century', 'decade', 'year']

export default function TimelinePage() {
  const { worldId } = useParams()
  const [zoom, setZoom] = useState<Zoom>('era')
  const [showRels, setShowRels] = useState(false)

  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  const timeline = useQuery(
    getTimelineOptions({
      path: { world_id: worldId! },
      query: { relationships: showRels },
    }),
  )
  const { calendar } = useActiveCalendar(worldId)

  const typeById = new Map((types.data ?? []).map((t) => [t.id, t]))
  const items = timeline.data && calendar
    ? mergeItems(
        timeline.data.entities,
        showRels ? timeline.data.relationships : [],
        calendar,
      )
    : []
  const groups = calendar ? groupByEra(items, zoom, calendar) : []

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-ink">Timeline</h1>
        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-label="zoom" className="flex overflow-hidden rounded border border-hairline">
            {ZOOMS.map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setZoom(z)}
                className={`px-3 py-1 font-display text-sm transition-colors ${
                  zoom === z ? 'bg-primary/10 text-primary' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {z}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-sm text-ink-muted">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={showRels}
              onChange={(e) => setShowRels(e.target.checked)}
            />
            dated relationships
          </label>
        </div>
      </div>

      {(timeline.isPending || !calendar) && <p className="text-sm text-ink-faint">Loading…</p>}
      {timeline.isError && (
        <ErrorText>{errorDetail(timeline.error, 'Could not load the timeline')}</ErrorText>
      )}
      {timeline.isSuccess && calendar && items.length === 0 && (
        <p className="text-sm text-ink-muted">
          No dated entries yet — give events (or any entity) a start year and they will
          appear here in order.
        </p>
      )}

      {groups.map((group) => (
        <section key={group.label}>
          <SectionRule>{group.label}</SectionRule>
          <ul className="mt-3 ml-2 space-y-3 border-l border-dashed border-hairline pl-5">
            {group.items.map((item) => (
              <TimelineRow key={itemKey(item)} item={item} worldId={worldId!} typeById={typeById} calendar={calendar!} />
            ))}
          </ul>
        </section>
      ))}

      {timeline.data?.truncated && (
        <p className="text-xs text-ink-faint">
          Showing the first {items.length} dated entries.
        </p>
      )}
    </div>
  )
}

function itemKey(item: TimelineItem): string {
  return item.kind === 'entity' ? `e-${item.entity.id}` : `r-${item.rel.id}`
}

function TimelineRow({
  item,
  worldId,
  typeById,
  calendar,
}: {
  item: TimelineItem
  worldId: string
  typeById: Map<string, { color: string; name: string }>
  calendar: CalendarDef
}) {
  if (item.kind === 'entity') {
    const type = typeById.get(item.entity.entity_type_id)
    return (
      <li className="relative">
        <span
          aria-hidden
          className="absolute top-1.5 -left-[25px] h-2 w-2 rounded-full border border-hairline bg-surface"
          style={type ? { borderColor: type.color } : undefined}
        />
        <div className="flex flex-wrap items-baseline gap-2">
          <span
            className="font-mono text-xs text-ink-muted"
            title={fmtRange(item.entity, calendar)}
          >
            {fmtRange(item.entity, calendar)}
          </span>
          <Link
            to={`/worlds/${worldId}/entities/${item.entity.id}`}
            className="font-display font-medium text-primary hover:underline"
          >
            {item.entity.name}
          </Link>
          {type && <Badge color={type.color}>{type.name}</Badge>}
        </div>
        {item.entity.summary && (
          <p className="mt-0.5 font-prose text-sm text-ink-muted">{item.entity.summary}</p>
        )}
      </li>
    )
  }
  return (
    <li className="relative">
      <span aria-hidden className="thread-rule absolute top-2.5 -left-[25px] inline-block h-px w-4" />
      <div className="flex flex-wrap items-baseline gap-2 text-sm">
        <span
          className="font-mono text-xs text-ink-muted"
          title={fmtRange(item.rel, calendar)}
        >
          {fmtRange(item.rel, calendar)}
        </span>
        <Link
          to={`/worlds/${worldId}/entities/${item.rel.source.id}`}
          className="text-primary hover:underline"
        >
          {item.rel.source.name}
        </Link>
        <span className="text-ink-muted">{item.rel.label}</span>
        <Link
          to={`/worlds/${worldId}/entities/${item.rel.target.id}`}
          className="text-primary hover:underline"
        >
          {item.rel.target.name}
        </Link>
      </div>
    </li>
  )
}
