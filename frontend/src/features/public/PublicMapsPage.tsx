import { useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate } from 'react-router'
import { IconMap } from '@tabler/icons-react'
import { listPublicMapsOptions } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Badge, Card, ErrorText, Skeleton, SkeletonCards } from '../../components/ui'
import { mapPollInterval, useMapPollGaveUp } from '../maps/mapPolling'
import { publicMapThumbUrl } from './urls'
import { usePublicWorld } from './publicWorld'

/** MapsPage-thin (public, read-only): the same card grid and single-map
 * auto-forward as the private MapsPage, but no add/rename/replace/delete
 * chrome anywhere — a public visitor only ever browses toward the viewer. */
export default function PublicMapsPage() {
  const world = usePublicWorld()

  const attemptsRef = useRef(0)
  const maps = useQuery({
    ...listPublicMapsOptions({ path: { world_slug: world.slug } }),
    refetchInterval: (query) =>
      mapPollInterval(
        query.state.data?.some((m) => m.image_status === 'pending') ?? false,
        attemptsRef.current,
      ),
  })
  const pollGaveUp = useMapPollGaveUp(
    attemptsRef,
    maps.dataUpdatedAt,
    maps.data?.some((m) => m.image_status === 'pending') ?? false,
  )

  if (maps.isPending) return <SkeletonCards />
  if (maps.isError)
    return (
      <div className="px-4 py-10 text-center">
        <ErrorText>{errorDetail(maps.error, 'Could not load maps')}</ErrorText>
      </div>
    )

  // A world with exactly one map has no need for the list screen at all —
  // forward straight to the viewer, same as the private MapsPage.
  if (maps.data.length === 1) {
    return <Navigate to={`/p/${world.slug}/maps/${maps.data[0].id}`} replace />
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <h1 className="font-display text-2xl font-semibold text-ink">Maps</h1>

      {maps.data.length === 0 ? (
        <div className="rounded border border-dashed border-hairline px-6 py-16 text-center">
          <IconMap size={28} aria-hidden className="mx-auto mb-2 text-ink-faint" />
          <p className="mx-auto max-w-sm text-sm text-ink-muted">No maps to show yet.</p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {maps.data.map((map) => (
            <Link key={map.id} to={`/p/${world.slug}/maps/${map.id}`} className="block h-full">
              <Card
                className="h-full space-y-3 transition-colors hover:border-primary/50"
                padding="sm"
              >
                {map.image_status === 'ready' ? (
                  <img
                    src={publicMapThumbUrl(world.slug, map.id)}
                    alt={map.name}
                    className="aspect-video w-full rounded object-cover"
                  />
                ) : (
                  <Skeleton className="aspect-video w-full" />
                )}
                <div className="flex items-start justify-between gap-2">
                  <p className="truncate font-display text-sm font-medium text-ink">
                    {map.name}
                  </p>
                  {map.image_status === 'pending' && (
                    <Badge color="var(--color-note)">Processing</Badge>
                  )}
                  {map.image_status === 'failed' && (
                    <Badge color="var(--color-danger)">Failed</Badge>
                  )}
                </div>
                <p className="text-xs text-ink-muted">
                  {map.pin_count} {map.pin_count === 1 ? 'pin' : 'pins'}
                </p>
                {map.image_status === 'pending' && pollGaveUp && (
                  <p className="text-xs text-ink-muted">Still processing. Reload to check again.</p>
                )}
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
