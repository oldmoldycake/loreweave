import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import {
  IconAffiliate,
  IconArticle,
  IconCategory,
  IconMap,
  IconSettings,
  IconTimeline,
} from '@tabler/icons-react'
import {
  getWorldOptions,
  listEntitiesOptions,
  listEntityTypesOptions,
  listWorldMapsOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Badge, Card, PageError, Skeleton, SkeletonCards } from '../../components/ui'
import type { IconComponent } from '../../components/ui'
import { mediaThumbUrl } from '../media/urls'
import { formatRelativeTime } from './relativeTime'
import { worldCoverUrl } from './urls'

// The "Recently edited" strip: the five most-recently-touched entities via the
// same `sort: 'updated'` the entity browser exposes as "Recently edited" (v1.8).
const RECENT_LIMIT = 5

export default function WorldDashboardPage() {
  const { worldId } = useParams()
  const world = useQuery(getWorldOptions({ path: { world_id: worldId! } }))
  // Recently-edited entities for the activity strip — a small, cheap page.
  const recent = useQuery(
    listEntitiesOptions({
      path: { world_id: worldId! },
      query: { sort: 'updated', limit: RECENT_LIMIT },
    }),
  )
  // Type metadata for the recent rows' badges — shares the entity browser's
  // `listEntityTypes` cache key.
  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  // Maps count reuses the Maps tab's exact query options, so once that tab has
  // been visited this reads straight from cache — no extra request, no new
  // endpoint. Undefined until it loads, so the count stays hidden till then.
  const maps = useQuery(listWorldMapsOptions({ path: { world_id: worldId! } }))

  if (world.isPending) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10">
        <SkeletonCards count={5} />
      </div>
    )
  }
  if (world.isError) {
    return <PageError message={errorDetail(world.error, 'World not found')} />
  }

  const edited = formatRelativeTime(world.data.last_entity_edit)
  const recentItems = recent.data?.items ?? []
  const typeById = new Map((types.data ?? []).map((t) => [t.id, t]))

  // Quick-link cards, one per world tab in WorldTabBar's canonical order.
  // Counts appear only where they're already free: entities from `WorldOut`,
  // maps from the shared `listWorldMaps` cache.
  const quickLinks: {
    path: string
    label: string
    icon: IconComponent
    blurb: string
    count?: number
  }[] = [
    {
      path: 'entities',
      label: 'Entities',
      icon: IconArticle,
      blurb: 'People, places, events and more',
      count: world.data.entity_count,
    },
    {
      path: 'timeline',
      label: 'Timeline',
      icon: IconTimeline,
      blurb: 'Dated events in order, from first year to last',
    },
    {
      path: 'graph',
      label: 'Graph',
      icon: IconAffiliate,
      blurb: 'Explore the web of connections between entities',
    },
    {
      path: 'maps',
      label: 'Maps',
      icon: IconMap,
      blurb: 'Pin entities onto uploaded maps',
      count: maps.data?.length,
    },
    {
      path: 'types',
      label: 'Types',
      icon: IconCategory,
      blurb: 'Shape your own entity types, fields and templates',
    },
    {
      path: 'settings',
      label: 'Settings',
      icon: IconSettings,
      blurb: 'Members, invitations and calendars',
    },
  ]

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <header>
        {/* Cover hero: original art (the cover has no display rendition), only
            once ready. No cover — or still pending/failed — degrades to the
            plain header below, never a gray placeholder. */}
        {world.data.cover_status === 'ready' && (
          <img
            src={worldCoverUrl(worldId!)}
            alt=""
            className="mb-4 aspect-[3/1] w-full rounded object-cover"
          />
        )}
        <h1 className="font-display text-2xl font-semibold text-ink">{world.data.name}</h1>
        {world.data.description && (
          <p className="mt-1 text-sm text-ink-muted">{world.data.description}</p>
        )}
        <p className="mt-2 text-xs text-ink-faint">
          {world.data.entity_count} {world.data.entity_count === 1 ? 'entity' : 'entities'}
          {edited && ` · edited ${edited}`}
        </p>
      </header>

      {(recent.isPending || recentItems.length > 0) && (
        <section aria-labelledby="recent-heading">
          <h2
            id="recent-heading"
            className="mb-3 font-display text-sm font-medium text-ink-muted"
          >
            Recently edited
          </h2>
          {recent.isPending ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : (
            <ul className="space-y-2">
              {recentItems.map((e) => {
                const type = typeById.get(e.entity_type_id)
                return (
                  <li key={e.id}>
                    <Link
                      to={`/worlds/${worldId}/entities/${e.id}`}
                      className="flex items-center gap-3 rounded border border-hairline bg-surface px-3 py-2 transition-colors hover:border-primary/50"
                    >
                      {e.portrait_media_id ? (
                        <img
                          src={mediaThumbUrl(worldId!, e.portrait_media_id)}
                          alt=""
                          className="h-9 w-9 shrink-0 rounded border border-hairline object-cover"
                        />
                      ) : (
                        <span
                          aria-hidden
                          className="h-9 w-9 shrink-0 rounded border border-hairline bg-ground"
                        />
                      )}
                      <span className="min-w-0 flex-1 truncate font-display text-sm font-medium text-ink">
                        {e.name}
                      </span>
                      {type && <Badge color={type.color}>{type.name}</Badge>}
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      <section className="grid gap-3 sm:grid-cols-3">
        {quickLinks.map(({ path, label, icon: Icon, blurb, count }) => (
          <Link key={path} to={`/worlds/${worldId}/${path}`}>
            <Card className="h-full transition-colors hover:border-primary/50">
              <div className="flex items-center gap-2">
                <Icon size={18} aria-hidden className="text-ink-faint" />
                <h2 className="font-display font-medium text-ink">{label}</h2>
                {count !== undefined && (
                  <span className="ml-auto rounded-full bg-ground px-2 py-0.5 text-xs font-medium text-ink-muted tabular-nums">
                    {count}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-ink-muted">{blurb}</p>
            </Card>
          </Link>
        ))}
      </section>
    </div>
  )
}
