import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import {
  createMapFeatureMutation,
  getWorldMapOptions,
  listEntityTypesOptions,
  listMapFeatureGroupsOptions,
  listMapFeaturesOptions,
  listMapFeaturesQueryKey,
  listWorldMapsOptions,
  updateMapFeatureMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { MapFeatureOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { ErrorText, SkeletonShell, useToast } from '../../components/ui'
import { mediaThumbUrl } from '../media/urls'
import { useActiveCalendar } from '../calendars/useCalendars'
import { fmtRange } from '../dates/dates'
import { useWorldRole } from '../worlds/useWorldRole'
import {
  addVertex,
  appendRun,
  beginDraw,
  canCommit,
  closeRing,
  commitPath,
  isClosingClick,
  removeLastVertex,
  type DrawKind,
  type DrawState,
} from './drawController'
import { DrawHint } from './DrawHint'
import { FeatureInspector } from './FeatureInspector'
import { FindInMap } from './FindInMap'
import { borrowRun, shapeAnchor, snapPoint, type SnapCandidate, type SnapHit } from './geometry'
import type { SidebarGroup } from './GroupTree'
import { KEYBOARD_OWNERS } from './keyboard'
import { MapBreadcrumb, useDeepLinkFeature, useDeepLinkId, useMapTrail } from './mapTrail'
import {
  MapCanvas,
  type DrawGestureContext,
  type MapCanvasHandle,
  type MapTool,
  type ShapeGeometry,
} from './MapCanvas'
import { DRAFT_LABELS, toCanvasModel, type CanvasPin, type GroupInfo, type Pt } from './mapData'
import { mapPollInterval, useMapPollGaveUp } from './mapPolling'
import { MapSidebar } from './MapSidebar'
import { MapTypeFilter } from './MapTypeFilter'
import { MapYearBar } from './MapYearBar'
import { useMapYear } from './mapYears'
import { PinPopover } from './PinPopover'
import { ZoomControls } from '../graph/ZoomControls'
import { mapRenderUrl } from './urls'

export default function MapViewerPage() {
  const { worldId, mapId } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const { canEdit } = useWorldRole(worldId)
  const canvasRef = useRef<MapCanvasHandle>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [activeTypes, setActiveTypes] = useState<Set<string>>(new Set())
  const [tool, setTool] = useState<MapTool>('select')
  const [draw, setDraw] = useState<DrawState | null>(null)
  const [snapPreview, setSnapPreview] = useState<Pt | null>(null)
  const [hiddenGroupIds, setHiddenGroupIds] = useState<Set<string>>(new Set())
  // The snap hit that produced the PREVIOUS vertex. Two consecutive vertices on
  // the same neighbouring ring is the signal to borrow the run between them.
  const lastHitRef = useRef<SnapHit | null>(null)

  const path = { world_id: worldId!, map_id: mapId! }

  const attemptsRef = useRef(0)
  const map = useQuery({
    ...getWorldMapOptions({ path }),
    refetchInterval: (query) =>
      mapPollInterval(query.state.data?.image_status === 'pending', attemptsRef.current),
  })
  const pollGaveUp = useMapPollGaveUp(
    attemptsRef,
    map.dataUpdatedAt,
    map.data?.image_status === 'pending',
  )
  const features = useQuery(listMapFeaturesOptions({ path }))
  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  const maps = useQuery(listWorldMapsOptions({ path: { world_id: worldId! } }))
  const groups = useQuery(listMapFeatureGroupsOptions({ path: { world_id: worldId! } }))
  const { calendar } = useActiveCalendar(worldId)
  const mapYear = useMapYear({
    features: features.data,
    calendar,
    latest: !canEdit,
    focusId: useDeepLinkId(),
  })

  const typesById = useMemo(
    () => new Map((types.data ?? []).map((t) => [t.id, { name: t.name, color: t.color }])),
    [types.data],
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
  const otherMaps = useMemo(
    () => (maps.data ?? []).filter((m) => m.id !== mapId).map((m) => ({ id: m.id, name: m.name })),
    [maps.data, mapId],
  )

  // Two independent axes on top of the year, both applied before the canvas
  // conversion because the view models carry neither the entity's type id nor the
  // raw group id in the form these filters need: group visibility (the sidebar tree, local and
  // ephemeral) and entity type (the floating filter, for every role).
  const visibleFeatures = useMemo(
    () =>
      mapYear.shown.filter(
        (f) =>
          (f.group_id === null || !hiddenGroupIds.has(f.group_id)) &&
          (!f.entity || activeTypes.size === 0 || activeTypes.has(f.entity.entity_type_id)),
      ),
    [mapYear.shown, hiddenGroupIds, activeTypes],
  )
  const { pins: canvasPins, shapes: canvasShapes } = useMemo(
    () => toCanvasModel(visibleFeatures, typesById, groupsById),
    [visibleFeatures, typesById, groupsById],
  )
  const groupIdsOnMap = useMemo(
    () =>
      new Set(
        (features.data ?? []).map((f) => f.group_id).filter((id): id is string => id !== null),
      ),
    [features.data],
  )
  const ungroupedCount = useMemo(
    () => (features.data ?? []).filter((f) => f.group_id === null).length,
    [features.data],
  )
  const selectedFeature = (features.data ?? []).find((f) => f.id === selectedId) ?? null

  const sizeCtxFor = (scale: number) => ({
    width: map.data?.width ?? 1,
    height: map.data?.height ?? 1,
    scale,
  })
  // Labels are single points with no run to borrow, so they are not snap
  // targets; regions and paths are.
  const snapCandidates = useMemo<SnapCandidate[]>(
    () =>
      canvasShapes
        .filter((s) => s.kind !== 'label')
        .map((s) => ({ id: s.id, rings: s.rings, closed: s.kind === 'region' })),
    [canvasShapes],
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
    basePath: `/worlds/${worldId}/maps`,
    mapId: mapId!,
    mapName: map.data?.name,
    year: mapYear.picked,
  })

  /** Where the camera should land for a feature id. */
  function pointOf(id: string): Pt | null {
    const pin = canvasPins.find((p) => p.id === id)
    if (pin) return [pin.x, pin.y]
    const shape = canvasShapes.find((s) => s.id === id)
    return shape && map.data ? shapeAnchor(shape, map.data.width, map.data.height) : null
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

  const updateFeature = useMutation({
    ...updateMapFeatureMutation(),
    mutationKey: ['move-map-feature', mapId],
    // One at a time: two quick drags must reach the server in order.
    scope: { id: `move-map-feature-${mapId}` },
    // Optimistic: patch the cached feature to the drop coords immediately, so
    // the model already agrees with the drop point when MapCanvas clears its
    // live dragPos on pointerup — no snap-back to the stale stored position.
    onMutate: async (variables) => {
      const key = listMapFeaturesQueryKey({ path })
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<MapFeatureOut[]>(key)
      const { feature_id } = variables.path
      const geometry = variables.body.geometry
      queryClient.setQueryData<MapFeatureOut[]>(key, (old) =>
        old?.map((f) => (f.id === feature_id ? { ...f, geometry: geometry ?? f.geometry } : f)),
      )
      return { previous, key }
    },
    onError: (error, _variables, ctx) => {
      if (ctx) queryClient.setQueryData(ctx.key, ctx.previous)
      toast.error(errorDetail(error, 'Move failed'))
    },
    onSuccess: (_moved, variables) => {
      // Not for shapes: they're reshaped corner by corner.
      const kind = rawFeaturesById.get(variables.path.feature_id)?.kind
      if (kind === 'pin') toast.success('Pin moved')
      if (kind === 'label') toast.success('Text moved')
    },
    onSettled: () => {
      // With another move on its way, what the server has now is already old.
      if (queryClient.isMutating({ mutationKey: ['move-map-feature', mapId] }) > 1) return
      return queryClient.invalidateQueries({ queryKey: listMapFeaturesQueryKey({ path }) })
    },
  })

  const createFeature = useMutation({
    ...createMapFeatureMutation(),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: listMapFeaturesQueryKey({ path }) })
      setDraw(null)
      // Land on the new feature with the inspector open — drawing something and
      // then hunting for it in the tree to name it would be absurd.
      setSelectedId(created.id)
      setTool('select')
    },
    // A drawn shape is still there, to try again.
    onError: (error) => toast.error(errorDetail(error, 'Could not add that feature')),
  })

  /** A tool switch abandons whatever was being drawn. Keeping the state alive
   * across the switch let Enter commit a region under the label tool, and let
   * path clicks accumulate into a stale region ring — `handleDrawClick` reads
   * `draw ?? beginDraw(kind)`, so a surviving session wins over the new kind. */
  function changeTool(next: MapTool) {
    if (next === tool) return
    setDraw(null)
    lastHitRef.current = null
    setSnapPreview(null)
    // The next thing gets drawn, not the last one edited. This also puts away
    // the popover, which would cover part of the map.
    if (next !== 'select') setSelectedId(null)
    setTool(next)
  }

  function commitDraw(state: DrawState) {
    if (createFeature.isPending) return
    const geometry = state.kind === 'region' ? { rings: [state.pts] } : { pts: state.pts }
    createFeature.mutate({
      path,
      body: { kind: state.kind, geometry, label: DRAFT_LABELS[state.kind] },
    })
    // It stays on the map until the server has it: tracing a border takes a
    // while, and a failed request must not throw that away.
    setDraw({ ...state, status: 'drawing' })
    lastHitRef.current = null
    setSnapPreview(null)
  }

  function finishDraw() {
    if (draw === null || !canCommit(draw)) return
    commitDraw(draw.kind === 'region' ? closeRing(draw) : commitPath(draw))
  }

  function handleDrawClick(pt: Pt, ctx: DrawGestureContext) {
    if (createFeature.isPending) return
    const size = sizeCtxFor(ctx.scale)
    if (tool === 'pin' || tool === 'label') {
      // Single-click kinds: no accumulation, no commit step. The placeholder
      // label is what satisfies the anchor CHECK before the user names it.
      createFeature.mutate({
        path,
        body: { kind: tool, geometry: { x: pt[0], y: pt[1] }, label: DRAFT_LABELS[tool] },
      })
      return
    }
    const kind: DrawKind = tool === 'region' ? 'region' : 'path'
    const state = draw ?? beginDraw(kind)
    const hit = snapPoint(pt, snapCandidates, size, ctx.altKey)
    const point = hit?.pt ?? pt
    if (isClosingClick(state, point, size)) {
      commitDraw(closeRing(state))
      return
    }
    const previous = lastHitRef.current
    const borrowing =
      hit !== null &&
      hit.onVertex &&
      previous !== null &&
      previous.onVertex &&
      previous.featureId === hit.featureId &&
      previous.ringIndex === hit.ringIndex &&
      state.pts.length > 0
    let next = state
    if (borrowing) {
      // Copy the neighbour's own vertices between the two snapped corners, so
      // the shared border is traced ONCE and both sides hold identical points.
      // Only vertex-to-vertex borrows: an edge hit has no run to copy, it is
      // just a point on a line.
      const ring = canvasShapes.find((s) => s.id === hit.featureId)?.rings[hit.ringIndex]
      const run = ring ? borrowRun(ring, previous.vertexIndex, hit.vertexIndex) : [point]
      next = run.slice(1).reduce((acc, p) => addVertex(acc, p), state)
      if (run.length <= 1) next = addVertex(state, point)
    } else {
      next = addVertex(state, point)
    }
    lastHitRef.current = hit
    setDraw(next)
    setSnapPreview(null)
  }

  function handleDrawRun(raw: Pt[], ctx: DrawGestureContext) {
    if ((tool !== 'region' && tool !== 'path') || createFeature.isPending) return
    const size = sizeCtxFor(ctx.scale)
    const next = appendRun(draw ?? beginDraw(tool), raw, size)
    // Traced all the way round, back to where it began: that's the whole region.
    const withoutEnd = removeLastVertex(next)
    if (next.pts.length > 0 && isClosingClick(withoutEnd, next.pts[next.pts.length - 1], size)) {
      commitDraw(closeRing(withoutEnd))
      return
    }
    setDraw(next)
    // A freehand run ends on a simplified point of the trail, not on a
    // neighbour's vertex, so there is nothing to borrow from next click.
    lastHitRef.current = null
  }

  function handleDrawMove(pt: Pt, ctx: DrawGestureContext) {
    if (tool !== 'region' && tool !== 'path') return
    const next = snapPoint(pt, snapCandidates, sizeCtxFor(ctx.scale), ctx.altKey)?.pt ?? null
    // An EDGE hit's pt comes out of projectOnSegment freshly allocated every
    // call, so plain setState never bails and every pointermove re-rendered the
    // page — canvas, every region path, and the whole sidebar. A vertex hit
    // returns the neighbour's own stable array, which is why this only ever
    // bit near edges.
    setSnapPreview((prev) => {
      if (prev === next) return prev
      if (prev !== null && next !== null && prev[0] === next[0] && prev[1] === next[1]) return prev
      return next
    })
  }

  // MapSidebar owns the V/P/R/L/T tool shortcuts, so they are deliberately
  // absent here — this handler only drives the shape in progress.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // instanceof, not a bare cast: a keydown dispatched on `window` has a
      // target with no `closest` at all, and calling it would throw.
      const el = e.target
      if (el instanceof HTMLElement && el.closest(KEYBOARD_OWNERS)) return
      if (e.key === 'Escape') {
        setDraw(null)
        lastHitRef.current = null
        setSnapPreview(null)
        setSelectedId(null)
        setTool('select')
        return
      }
      if (draw === null || createFeature.isPending) return
      if (e.key === 'Backspace') {
        e.preventDefault()
        setDraw(removeLastVertex(draw))
        lastHitRef.current = null
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        finishDraw()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draw, createFeature.isPending])

  function handleJump(id: string) {
    setSelectedId(id)
    glideTo(id)
  }

  function handlePinMoved(id: string, pos: { x: number; y: number }) {
    updateFeature.mutate({ path: { ...path, feature_id: id }, body: { geometry: pos } })
  }

  function snapCorner(shapeId: string, pt: Pt, ctx: DrawGestureContext): Pt {
    const others = snapCandidates.filter((candidate) => candidate.id !== shapeId)
    return snapPoint(pt, others, sizeCtxFor(ctx.scale), ctx.altKey)?.pt ?? pt
  }

  function handleShapeMoved(id: string, geometry: ShapeGeometry) {
    updateFeature.mutate({ path: { ...path, feature_id: id }, body: { geometry } })
  }

  function toggleType(id: string) {
    setActiveTypes((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleGroup(id: string) {
    setHiddenGroupIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  /** View-only: editing lives in the sidebar inspector now. */
  function renderPopoverContent(pin: CanvasPin) {
    const raw = rawFeaturesById.get(pin.id)
    const typeName = raw?.entity ? (typesById.get(raw.entity.entity_type_id)?.name ?? null) : null
    return (
      <PinPopover
        pin={pin}
        typeName={typeName}
        dates={fmtRange(raw ?? {}, calendar)}
        buildEntityHref={(p) => `/worlds/${worldId}/entities/${p.entity!.id}`}
        buildPortraitUrl={(mediaId) => mediaThumbUrl(worldId!, mediaId)}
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

  const drawingKind = tool === 'region' || tool === 'path' ? tool : null

  // The sidebar is next to the map, not on top of it: nothing on the map, and
  // no part of the map itself, may end up under it.
  return (
    <div className="flex h-full overflow-hidden">
      <div className="relative min-w-0 flex-1 overflow-hidden">
        {map.data.image_status === 'ready' && (
          <MapCanvas
            ref={canvasRef}
            width={map.data.width}
            height={map.data.height}
            imageUrl={mapRenderUrl(worldId!, mapId!, map.data.image_version)}
            pins={canvasPins}
            shapes={canvasShapes}
            selectedId={selectedId}
            onSelect={setSelectedId}
            tool={canEdit ? tool : 'select'}
            draft={
              drawingKind && { kind: drawingKind, pts: draw?.pts ?? [], snap: snapPreview }
            }
            onDrawClick={handleDrawClick}
            onDrawRun={handleDrawRun}
            onDrawMove={handleDrawMove}
            onDrawFinish={finishDraw}
            draggable={canEdit}
            editable={canEdit}
            onPinMoved={handlePinMoved}
            snapCorner={snapCorner}
            onShapeMoved={handleShapeMoved}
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
            {canEdit && (
              <Link
                className="text-sm text-primary underline-offset-2 hover:underline"
                to={`/worlds/${worldId}/maps`}
              >
                Replace the image from the maps list
              </Link>
            )}
          </div>
        )}

        <FindInMap features={findTargets} onJump={handleJump} />
        <MapTypeFilter
          types={(types.data ?? []).map((t) => ({ id: t.id, name: t.name }))}
          active={activeTypes}
          onToggle={toggleType}
        />

        <div className="pointer-events-none absolute top-4 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-2">
          <MapBreadcrumb
            trail={trail}
            currentName={map.data.name}
            crumbLinkFor={crumbLinkFor}
            className="pointer-events-auto"
          />
          {canEdit && tool !== 'select' && (
            <DrawHint tool={tool} corners={draw?.pts.length ?? 0} saving={createFeature.isPending} />
          )}
        </div>

        {mapYear.years && calendar && (
          <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex justify-center pr-12 sm:pl-12">
            <MapYearBar
              calendar={calendar}
              years={mapYear.years}
              year={mapYear.year}
              onChange={mapYear.setYear}
            />
          </div>
        )}

        <ZoomControls
          onZoomIn={() => canvasRef.current?.zoomIn()}
          onZoomOut={() => canvasRef.current?.zoomOut()}
          onFit={() => canvasRef.current?.fit()}
          onHome={() => navigate(`/worlds/${worldId}/maps`)}
          homeLabel="All maps"
        />
      </div>

      {canEdit && (
        <MapSidebar
          worldId={worldId!}
          mapId={mapId!}
          tool={tool}
          onToolChange={changeTool}
          groups={(groups.data ?? []) as SidebarGroup[]}
          groupIdsOnMap={groupIdsOnMap}
          ungroupedCount={ungroupedCount}
          hiddenGroupIds={hiddenGroupIds}
          onToggleGroup={toggleGroup}
          inspector={
            selectedFeature ? (
              <FeatureInspector
                key={selectedFeature.id}
                worldId={worldId!}
                mapId={mapId!}
                feature={selectedFeature}
                mapSize={{ width: map.data.width, height: map.data.height }}
                groups={(groups.data ?? []) as SidebarGroup[]}
                otherMaps={otherMaps}
                calendar={calendar}
                group={selectedFeature.group_id ? groupsById.get(selectedFeature.group_id) : undefined}
                typeColor={
                  selectedFeature.entity
                    ? (typesById.get(selectedFeature.entity.entity_type_id)?.color ?? null)
                    : null
                }
                onDeleted={() => setSelectedId(null)}
              />
            ) : undefined
          }
        />
      )}
    </div>
  )
}
