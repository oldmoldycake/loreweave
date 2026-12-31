import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import {
  getPublicMapOptions,
  listPublicMapFeaturesOptions,
  listPublicMapGroupsOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { ErrorText, SkeletonShell } from '../../components/ui'
import { FindInMap } from '../maps/FindInMap'
import { centroid } from '../maps/geometry'
import { fmtRange } from '../dates/dates'
import { MapBreadcrumb, useDeepLinkFeature, useDeepLinkId, useMapTrail } from '../maps/mapTrail'
import { MapCanvas, type MapCanvasHandle } from '../maps/MapCanvas'
import { MapLegend } from '../maps/MapLegend'
import { toCanvasModel, type CanvasPin, type GroupInfo, type Pt } from '../maps/mapData'
import { mapPollInterval, useMapPollGaveUp } from '../maps/mapPolling'
import { MapYearBar } from '../maps/MapYearBar'
import { useMapYear } from '../maps/mapYears'
import { PinPopover } from '../maps/PinPopover'
import { ZoomControls } from '../graph/ZoomControls'
import { publicMapRenderUrl, publicMediaThumbUrl } from './urls'
import { publicEngineDefFrom } from './publicCalendar'
import { usePublicWorld } from './publicWorld'

/** MapViewerPage-thin (public, read-only): no placing/dragging/PinEditor/
 * editor chrome anywhere, and no type filter (matches the public graph's
 * filter posture — see PublicGraphPage) — just the canvas, FindInMap,
 * ZoomControls, and a breadcrumb trail across nested map-link pins (trail
 * bookkeeping + absolute-path navigation shared with the private
 * MapViewerPage via ../maps/mapTrail). */
export default function PublicMapViewerPage() {
  const world = usePublicWorld()
  const { mapId } = useParams()
  const navigate = useNavigate()
  const canvasRef = useRef<MapCanvasHandle>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const path = { world_slug: world.slug, map_id: mapId! }

  const attemptsRef = useRef(0)
  const map = useQuery({
    ...getPublicMapOptions({ path }),
    refetchInterval: (query) =>
      mapPollInterval(query.state.data?.image_status === 'pending', attemptsRef.current),
  })
  const pollGaveUp = useMapPollGaveUp(
    attemptsRef,
    map.dataUpdatedAt,
    map.data?.image_status === 'pending',
  )
  const features = useQuery(listPublicMapFeaturesOptions({ path }))
  const groups = useQuery(listPublicMapGroupsOptions({ path: { world_slug: world.slug } }))
  const calendar = useMemo(
    () => (world.calendar ? publicEngineDefFrom(world.calendar) : null),
    [world.calendar],
  )
  const mapYear = useMapYear({
    features: features.data,
    calendar,
    latest: true,
    focusId: useDeepLinkId(),
  })

  // world.types is already the whole world's type roster (fetched once by
  // PublicLayout) — no separate entity-types query needed, unlike the
  // private viewer.
  const typesById = useMemo(
    () => new Map(world.types.map((t) => [t.id, { name: t.name, color: t.color }])),
    [world.types],
  )
  const rawFeaturesById = useMemo(
    () => new Map((features.data ?? []).map((f) => [f.id, f])),
    [features.data],
  )
  const groupsById = useMemo(
    () =>
      new Map(
        (groups.data ?? []).map((g) => [
          g.id,
          // fill arrives as `str` on the wire; a DB CHECK fixes the vocabulary.
          { name: g.name, color: g.color, fill: g.fill as GroupInfo['fill'] },
        ]),
      ),
    [groups.data],
  )
  const { pins: canvasPins, shapes: canvasShapes } = useMemo(
    () => toCanvasModel(mapYear.shown, typesById, groupsById),
    [mapYear.shown, typesById, groupsById],
  )

  const findTargets = useMemo(
    () =>
      [...canvasPins, ...canvasShapes].map(({ id, name, color }) => ({
        id,
        name,
        color,
        dates: fmtRange(rawFeaturesById.get(id) ?? {}, calendar),
      })),
    [canvasPins, canvasShapes, rawFeaturesById, calendar],
  )

  const { trail, openMap, crumbLinkFor } = useMapTrail({
    basePath: `/p/${world.slug}/maps`,
    mapId: mapId!,
    mapName: map.data?.name,
    year: mapYear.picked,
  })

  /** Where the camera should land for a feature id: a pin's coordinate, a
   * label's anchor, or a region/path's centroid. */
  function pointOf(id: string): Pt | null {
    const pin = canvasPins.find((p) => p.id === id)
    if (pin) return [pin.x, pin.y]
    const shape = canvasShapes.find((s) => s.id === id)
    if (!shape) return null
    if (shape.point) return shape.point
    return shape.rings[0]?.length ? centroid(shape.rings[0]) : null
  }

  function glideTo(id: string) {
    const point = pointOf(id)
    if (point) canvasRef.current?.glideTo(point[0], point[1])
  }

  useDeepLinkFeature({
    features: features.data,
    onArrive: (featureId) => {
      setSelectedId(featureId)
      glideTo(featureId)
    },
  })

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
    glideTo(id)
  }

  function renderPopoverContent(pin: CanvasPin) {
    const raw = rawFeaturesById.get(pin.id)
    const typeName = raw?.entity ? (typesById.get(raw.entity.entity_type_id)?.name ?? null) : null
    return (
      <PinPopover
        pin={pin}
        typeName={typeName}
        dates={fmtRange(raw ?? {}, calendar)}
        buildEntityHref={(p) => `/p/${world.slug}/e/${p.entity!.slug}`}
        buildPortraitUrl={(mediaId) => publicMediaThumbUrl(world.slug, mediaId)}
        onOpenMap={openMap}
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
          imageUrl={publicMapRenderUrl(world.slug, mapId!, map.data.image_version)}
          pins={canvasPins}
          shapes={canvasShapes}
          selectedId={selectedId}
          onSelect={setSelectedId}
          renderPopover={renderPopoverContent}
        />
      )}
      {map.data.image_status === 'pending' && (
        <div className="flex h-full flex-col items-center justify-center gap-3">
          <SkeletonShell />
          <p className="text-sm text-ink-muted">
            {pollGaveUp ? 'Still processing. Reload to check again.' : 'Processing map image…'}
          </p>
        </div>
      )}
      {map.data.image_status === 'failed' && (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
          <ErrorText>This map's image could not be processed.</ErrorText>
        </div>
      )}

      <FindInMap features={findTargets} onJump={handleJump} />
      <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex flex-col items-start gap-2 pr-12">
        {/* The public counterpart of the sidebar's group tree: what the colours
            mean, with nothing to click. */}
        <MapLegend
          groups={(groups.data ?? []).map((g) => ({
            id: g.id,
            name: g.name,
            color: g.color,
            fill: g.fill as 'band' | 'flat' | 'none',
          }))}
          groupIdsOnMap={
            new Set(
              (features.data ?? [])
                .map((f) => f.group_id)
                .filter((id): id is string => id !== null && id !== undefined),
            )
          }
        />
        {mapYear.years && calendar && (
          <div className="flex w-full justify-center sm:pl-12">
            <MapYearBar
              calendar={calendar}
              years={mapYear.years}
              year={mapYear.year}
              onChange={mapYear.setYear}
            />
          </div>
        )}
      </div>

      <MapBreadcrumb
        trail={trail}
        currentName={map.data.name}
        crumbLinkFor={crumbLinkFor}
        className="absolute top-4 left-1/2 z-20 -translate-x-1/2"
      />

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
