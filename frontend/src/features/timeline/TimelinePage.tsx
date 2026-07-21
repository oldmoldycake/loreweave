import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { IconCalendarTime } from '@tabler/icons-react'
import {
  getTimelineOptions,
  listEntityTypesOptions,
  publicTimelineOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Badge, Checkbox, ErrorText, SectionRule, SegmentedControl, SkeletonRows } from '../../components/ui'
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

/** Which world/back-end surface to read from. A bare worldId string
 * (the implicit default below) is private, so every existing call site
 * (`<TimelinePage />`) keeps behaving unchanged. */
export type TimelineSource =
  | { mode: 'private'; worldId: string }
  | { mode: 'public'; worldSlug: string }

export type TimelinePageProps = {
  source?: TimelineSource
  /** Public worlds have no standalone entity-type-list endpoint — the
   * caller (PublicTimelinePage) supplies its already-fetched
   * PublicWorldOut.types here instead of TimelinePage re-querying one. */
  entityTypes?: { id: string; color: string; name: string }[]
  /** Public worlds expose their calendar on PublicWorldOut, already
   * converted to engine form by the caller (publicEngineDefFrom) —
   * overrides the private useActiveCalendar query when provided. */
  calendar?: CalendarDef | null
  /** Entity-link href override — public callers route to
   * `/p/{worldSlug}/e/{entitySlug}`. Defaults to the private
   * `/worlds/{worldId}/entities/{entityId}` route keyed by id. */
  buildEntityHref?: (ref: { id: string; slug: string }) => string
}

export default function TimelinePage({
  source,
  entityTypes: entityTypesOverride,
  calendar: calendarOverride,
  buildEntityHref,
}: TimelinePageProps = {}) {
  const { worldId: routeWorldId } = useParams()
  const resolved: TimelineSource = source ?? { mode: 'private', worldId: routeWorldId! }
  const isPublic = resolved.mode === 'public'
  const worldId = resolved.mode === 'private' ? resolved.worldId : ''
  const worldSlug = resolved.mode === 'public' ? resolved.worldSlug : ''

  const [zoom, setZoom] = useState<Zoom>('era')
  const [showRels, setShowRels] = useState(false)

  const privateTypes = useQuery({
    ...listEntityTypesOptions({ path: { world_id: worldId } }),
    enabled: !isPublic,
  })
  const privateTimeline = useQuery({
    ...getTimelineOptions({ path: { world_id: worldId }, query: { relationships: showRels } }),
    enabled: !isPublic,
  })
  const publicTimelineQuery = useQuery({
    ...publicTimelineOptions({ path: { world_slug: worldSlug }, query: { relationships: showRels } }),
    enabled: isPublic,
  })
  const { calendar: privateCalendar } = useActiveCalendar(isPublic ? undefined : worldId)

  const timeline = isPublic ? publicTimelineQuery : privateTimeline
  const calendar = isPublic ? (calendarOverride ?? null) : privateCalendar
  const entityHref = buildEntityHref ?? ((ref: { id: string }) => `/worlds/${worldId}/entities/${ref.id}`)

  const typeById = new Map(
    (isPublic ? (entityTypesOverride ?? []) : (privateTypes.data ?? [])).map((t) => [t.id, t]),
  )
  const items = timeline.data && calendar
    ? mergeItems(
        timeline.data.entities,
        showRels ? timeline.data.relationships : [],
        calendar,
      )
    : []
  const groups = calendar ? groupByEra(items, zoom, calendar) : []

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-ink">Timeline</h1>
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            aria-label="zoom"
            options={ZOOMS.map((z) => ({ value: z, label: capitalize(z) }))}
            value={zoom}
            onValueChange={(v) => setZoom(v as Zoom)}
          />
          <Checkbox
            label="Dated relationships"
            checked={showRels}
            onCheckedChange={setShowRels}
          />
        </div>
      </div>

      {(timeline.isPending || !calendar) && <SkeletonRows count={4} />}
      {timeline.isError && (
        <ErrorText>{errorDetail(timeline.error, 'Could not load the timeline')}</ErrorText>
      )}
      {timeline.isSuccess && calendar && items.length === 0 && (
        <div className="rounded border border-dashed border-hairline px-6 py-10 text-center">
          <IconCalendarTime size={28} aria-hidden className="mx-auto mb-2 text-ink-faint" />
          <p className="text-sm text-ink-muted">
            No dated entries yet — give events (or any entity) a start year and they will
            appear here in order.
          </p>
        </div>
      )}

      {groups.map((group) => (
        <section key={group.label}>
          <SectionRule>{group.label}</SectionRule>
          <ul className="mt-3 ml-2 space-y-3 border-l border-dashed border-hairline pl-5">
            {group.items.map((item) => (
              <TimelineRow key={itemKey(item)} item={item} entityHref={entityHref} typeById={typeById} calendar={calendar!} />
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

/** Display-only casing for zoom labels — the lowercase Zoom value itself
 * (used as SegmentedControl value/state and passed to groupByEra) must
 * stay untouched. */
function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function TimelineRow({
  item,
  entityHref,
  typeById,
  calendar,
}: {
  item: TimelineItem
  entityHref: (ref: { id: string; slug: string }) => string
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
            to={entityHref(item.entity)}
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
          to={entityHref(item.rel.source)}
          className="text-primary hover:underline"
        >
          {item.rel.source.name}
        </Link>
        <span className="text-ink-muted">{item.rel.label}</span>
        <Link
          to={entityHref(item.rel.target)}
          className="text-primary hover:underline"
        >
          {item.rel.target.name}
        </Link>
      </div>
    </li>
  )
}
