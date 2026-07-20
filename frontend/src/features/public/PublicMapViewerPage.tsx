import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import {
  getPublicMapOptions,
  listPublicMapPinsOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { ErrorText, SkeletonShell } from '../../components/ui'
import { FindInMap } from '../maps/FindInMap'
import { MapCanvas, type MapCanvasHandle } from '../maps/MapCanvas'
import { toCanvasPins, type CanvasPin } from '../maps/mapData'
import { PinPopover } from '../maps/PinPopover'
import { ZoomControls } from '../graph/ZoomControls'
import { publicMapRenderUrl, publicMediaThumbUrl } from './urls'
import { usePublicWorld } from './publicWorld'

type TrailEntry = { id: string; name: string }

/** MapViewerPage-thin (public, read-only): no placing/dragging/PinEditor/
 * editor chrome anywhere, and no type filter (matches the public graph's
 * filter posture — see PublicGraphPage) — just the canvas, FindInMap,
 * ZoomControls, and a breadcrumb trail across nested map-link pins. */
export default function PublicMapViewerPage() {
  const world = usePublicWorld()
  const { mapId } = useParams()
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const canvasRef = useRef<MapCanvasHandle>(null)
  const deepLinkedRef = useRef(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const path = { world_slug: world.slug, map_id: mapId! }

  const map = useQuery({
    ...getPublicMapOptions({ path }),
    refetchInterval: (query) => (query.state.data?.image_status === 'pending' ? 2000 : false),
  })
  const pins = useQuery(listPublicMapPinsOptions({ path }))

  // world.types is already the whole world's type roster (fetched once by
  // PublicLayout) — no separate entity-types query needed, unlike the
  // private viewer.
  const typesById = useMemo(
    () => new Map(world.types.map((t) => [t.id, { name: t.name, color: t.color }])),
    [world.types],
  )
  const rawPinsById = useMemo(() => new Map((pins.data ?? []).map((p) => [p.id, p])), [pins.data])
  const canvasPins = useMemo(
    () => toCanvasPins(pins.data ?? [], typesById),
    [pins.data, typesById],
  )

  const trail: TrailEntry[] = (location.state as { trail?: TrailEntry[] } | null)?.trail ?? []

  function trailUpTo(id: string): TrailEntry[] {
    const idx = trail.findIndex((c) => c.id === id)
    return idx === -1 ? [] : trail.slice(0, idx)
  }

  // One-shot ?pin= deep link: select + glide once the pin is actually in the
  // loaded list, then never again — same rationale as the private viewer
  // (a background refetch must not keep yanking the view back).
  useEffect(() => {
    if (deepLinkedRef.current) return
    const pinId = searchParams.get('pin')
    if (!pinId) return
    if (!pins.data?.some((p) => p.id === pinId)) return
    deepLinkedRef.current = true
    setSelectedId(pinId)
    canvasRef.current?.glideToPin(pinId)
  }, [pins.data, searchParams])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return
      if (e.key === 'Escape') setSelectedId(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function handleJump(id: string) {
    setSelectedId(id)
    canvasRef.current?.glideToPin(id)
  }

  function handleOpenMap(targetId: string) {
    // Same absolute-path requirement as the private viewer's task-10
    // deviation: `maps` and `maps/:mapId` are SIBLING routes under
    // `/p/:worldSlug`, so a relative `../${targetId}` resolves against the
    // parent route (`/p/:worldSlug`) and 404s — see MapViewerPage.tsx's
    // handleOpenMap for the full rationale (verified against React Router's
    // resolveTo source).
    navigate(`/p/${world.slug}/maps/${targetId}`, {
      state: { trail: [...trail, { id: mapId!, name: map.data?.name ?? '' }] },
    })
  }

  function renderPopoverContent(pin: CanvasPin) {
    const raw = rawPinsById.get(pin.id)
    const typeName = raw?.entity ? (typesById.get(raw.entity.entity_type_id)?.name ?? null) : null
    return (
      <PinPopover
        pin={pin}
        typeName={typeName}
        buildEntityHref={(p) => `/p/${world.slug}/e/${p.entity!.slug}`}
        buildPortraitUrl={(mediaId) => publicMediaThumbUrl(world.slug, mediaId)}
        onOpenMap={handleOpenMap}
      />
    )
  }

  if (map.isPending) return <SkeletonShell />
  if (map.isError)
    return (
      <div className="px-4 py-10 text-center">
        <ErrorText>{errorDetail(map.error, 'Map not found')}</ErrorText>
      </div>
    )

  return (
    <div className="relative h-full overflow-hidden">
      {map.data.image_status === 'ready' && (
        <MapCanvas
          ref={canvasRef}
          width={map.data.width}
          height={map.data.height}
          imageUrl={publicMapRenderUrl(world.slug, mapId!)}
          pins={canvasPins}
          selectedId={selectedId}
          onSelect={setSelectedId}
          renderPopover={renderPopoverContent}
        />
      )}
      {map.data.image_status === 'pending' && (
        <div className="flex h-full flex-col items-center justify-center gap-3">
          <SkeletonShell />
          <p className="text-sm text-ink-muted">Processing map image…</p>
        </div>
      )}
      {map.data.image_status === 'failed' && (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
          <ErrorText>This map's image could not be processed.</ErrorText>
        </div>
      )}

      <FindInMap pins={canvasPins} onJump={handleJump} />

      {trail.length > 0 && (
        <nav
          aria-label="Map breadcrumb"
          className="absolute top-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full border border-hairline bg-surface px-3 py-1 text-xs shadow-md"
        >
          {trail.map((crumb) => (
            <span key={crumb.id} className="flex items-center gap-1">
              <Link
                className="text-primary hover:underline"
                to={`/p/${world.slug}/maps/${crumb.id}`}
                state={{ trail: trailUpTo(crumb.id) }}
              >
                {crumb.name}
              </Link>
              <span aria-hidden className="text-ink-faint">
                /
              </span>
            </span>
          ))}
          <span className="text-ink">{map.data.name}</span>
        </nav>
      )}

      <ZoomControls
        onZoomIn={() => canvasRef.current?.zoomIn()}
        onZoomOut={() => canvasRef.current?.zoomOut()}
        onFit={() => canvasRef.current?.fit()}
        onHome={() => navigate(`/p/${world.slug}/maps`)}
        homeLabel="All maps"
      />
    </div>
  )
}
