import { useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'

export type TrailEntry = { id: string; name: string }

/** What one map hands to the next: the way back, and the year being looked at
 * (null for all of them, undefined if none was picked). */
export type MapLocationState = { trail?: TrailEntry[]; year?: number | null }

type CrumbLink = { to: string; state: MapLocationState }

/**
 * Breadcrumb-trail bookkeeping + absolute-path map navigation, shared by
 * both the private MapViewerPage and the public PublicMapViewerPage — the
 * two viewer surfaces used to duplicate this near-verbatim.
 *
 * `basePath` is this surface's `.../maps` prefix (`/worlds/{worldId}/maps`
 * or `/p/{worldSlug}/maps`) — every navigation this hook issues is built as
 * `${basePath}/${id}`, an ABSOLUTE path.
 *
 * WHY ABSOLUTE, NOT RELATIVE (`../${id}`): both route trees declare `maps`
 * and `maps/:mapId` as SIBLING <Route> elements, not nested ones. React
 * Router's default relative="route" navigation pops one matched *Route
 * element* per "..", not one URL segment — so `navigate('../targetId')`
 * from a map viewer resolves against the PARENT route (`/worlds/:worldId`
 * or `/p/:worldSlug`), landing on `.../{targetId}` and 404ing (verified
 * against React Router's resolveTo source via Context7, task-10). Every
 * other page in this app navigates with a fully-qualified path for exactly
 * this reason. This is now the ONE place that rationale needs to live —
 * both viewer pages route their map-link navigation through here instead of
 * each carrying its own copy of this comment (and its own chance to drift
 * out of sync with the route tree it depends on).
 */
export function useMapTrail({
  basePath,
  mapId,
  mapName,
  year,
}: {
  basePath: string
  mapId: string
  mapName: string | undefined
  year: number | null | undefined
}) {
  const location = useLocation()
  const navigate = useNavigate()

  const trail: TrailEntry[] = (location.state as MapLocationState | null)?.trail ?? []

  function trailUpTo(id: string): TrailEntry[] {
    const idx = trail.findIndex((c) => c.id === id)
    return idx === -1 ? [] : trail.slice(0, idx)
  }

  function openMap(targetId: string) {
    navigate(`${basePath}/${targetId}`, {
      state: { trail: [...trail, { id: mapId, name: mapName ?? '' }], year },
    })
  }

  function crumbLinkFor(crumb: TrailEntry): CrumbLink {
    return { to: `${basePath}/${crumb.id}`, state: { trail: trailUpTo(crumb.id), year } }
  }

  return { trail, openMap, crumbLinkFor }
}

/** The feature the page was opened for, if any. */
export function useDeepLinkId(): string | null {
  const [searchParams] = useSearchParams()
  return searchParams.get('feature') ?? searchParams.get('pin')
}

/** One-shot deep link: `?feature=` is the v2.0 spelling, `?pin=` stays a live
 * alias because the migration preserved pin ids, so links already in the wild
 * keep working. Fires `onArrive(id)` once the feature is actually present in
 * the loaded list, then never again — a background refetch (a pending-image
 * poll, a feature-moved invalidate) must not keep re-triggering it. `onArrive`
 * is read through a ref rather than listed in the effect's own dependency
 * array, so an inline closure at the call site (the common case:
 * `(id) => { setSelectedId(id); glideTo(id) }`) doesn't force the effect to
 * re-evaluate on every render. */
export function useDeepLinkFeature<T extends { id: string }>({
  features,
  onArrive,
}: {
  features: T[] | undefined
  onArrive(featureId: string): void
}) {
  const featureId = useDeepLinkId()
  const deepLinkedRef = useRef(false)
  const onArriveRef = useRef(onArrive)
  onArriveRef.current = onArrive

  useEffect(() => {
    if (deepLinkedRef.current) return
    if (!featureId) return
    if (!features?.some((f) => f.id === featureId)) return
    deepLinkedRef.current = true
    onArriveRef.current(featureId)
  }, [features, featureId])
}

/** The breadcrumb trail's <nav>, shared verbatim by both viewer surfaces.
 * Presentational only — `trail`/`crumbLinkFor` come from useMapTrail above;
 * renders nothing when the trail is empty (no map-link navigation has
 * happened yet this session). `className` lets each page fold in its own
 * absolute positioning: the private viewer nests this inside a flex column
 * it shares with its "Add pin" button, the public viewer positions it
 * standalone. */
export function MapBreadcrumb({
  trail,
  currentName,
  crumbLinkFor,
  className = '',
}: {
  trail: TrailEntry[]
  currentName: string
  crumbLinkFor(crumb: TrailEntry): CrumbLink
  className?: string
}) {
  if (trail.length === 0) return null
  return (
    <nav
      aria-label="Map breadcrumb"
      className={`flex items-center gap-1 rounded-full border border-hairline bg-surface px-3 py-1 text-xs shadow-md ${className}`}
    >
      {trail.map((crumb) => {
        const link = crumbLinkFor(crumb)
        return (
          <span key={crumb.id} className="flex items-center gap-1">
            <Link className="text-primary hover:underline" to={link.to} state={link.state}>
              {crumb.name}
            </Link>
            <span aria-hidden className="text-ink-faint">
              /
            </span>
          </span>
        )
      })}
      <span className="text-ink">{currentName}</span>
    </nav>
  )
}
