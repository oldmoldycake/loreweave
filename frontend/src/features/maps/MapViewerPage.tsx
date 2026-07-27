import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import { IconPlus, IconX } from '@tabler/icons-react'
import {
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
import { Button, ErrorText, SkeletonShell, useToast } from '../../components/ui'
import { mediaThumbUrl } from '../media/urls'
import { useWorldRole } from '../worlds/useWorldRole'
import { FindInMap } from './FindInMap'
import { centroid } from './geometry'
import { MapBreadcrumb, useDeepLinkFeature, useMapTrail } from './mapTrail'
import { MapCanvas, type MapCanvasHandle } from './MapCanvas'
import { toCanvasModel, type CanvasPin, type GroupInfo, type Pt } from './mapData'
import { mapPollInterval, useMapPollGaveUp } from './mapPolling'
import { MapTypeFilter } from './MapTypeFilter'
import { PinEditor } from './PinEditor'
import { PinPopover } from './PinPopover'
import { ZoomControls } from '../graph/ZoomControls'
import { mapRenderUrl } from './urls'

// A synthetic pin id for the in-progress "new pin" placement — never a real
// server id, so it can never collide with one. Injected into the pins array
// handed to MapCanvas so the canvas's own popover-anchoring logic (which
// only knows how to anchor to a pin it already has) can position the
// PinEditor at the placed coordinate, same as it would for a real pin.
const DRAFT_PIN_ID = '__draft-pin__'

export default function MapViewerPage() {
  const { worldId, mapId } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const { canEdit } = useWorldRole(worldId)
  const canvasRef = useRef<MapCanvasHandle>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [placing, setPlacing] = useState(false)
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null)
  const [editing, setEditing] = useState(false)
  const [activeTypes, setActiveTypes] = useState<Set<string>>(new Set())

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

  // The type filter only ever hides entity-linked features (map/label ones
  // have no entity_type_id to match against) — filter the RAW features before
  // the canvas conversion, since the view models don't carry the type id.
  const filteredFeatures = useMemo(
    () =>
      (features.data ?? []).filter(
        (f) => !f.entity || activeTypes.size === 0 || activeTypes.has(f.entity.entity_type_id),
      ),
    [features.data, activeTypes],
  )
  const { pins: canvasPins, shapes: canvasShapes } = useMemo(
    () => toCanvasModel(filteredFeatures, typesById, groupsById),
    [filteredFeatures, typesById, groupsById],
  )
  const canvasPinsWithDraft = useMemo(() => {
    if (!draft) return canvasPins
    const draftPin: CanvasPin = {
      id: DRAFT_PIN_ID,
      x: draft.x,
      y: draft.y,
      name: 'New pin',
      color: 'var(--color-primary)',
      kind: 'label',
      hidden: false,
      entity: null,
      targetMapId: null,
    }
    return [...canvasPins, draftPin]
  }, [canvasPins, draft])

  const { trail, openMap, crumbLinkFor } = useMapTrail({
    basePath: `/worlds/${worldId}/maps`,
    mapId: mapId!,
    mapName: map.data?.name,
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
      if (e.key !== 'Escape') return
      setPlacing(false)
      setDraft(null)
      setSelectedId(null)
      setEditing(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const updateFeature = useMutation({
    ...updateMapFeatureMutation(),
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
    onError: (_err, _variables, ctx) => {
      if (ctx) queryClient.setQueryData(ctx.key, ctx.previous)
      toast.error('Move failed')
    },
    onSuccess: () => {
      toast.success('Pin moved')
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: listMapFeaturesQueryKey({ path }) }),
  })

  function handleSelect(id: string | null) {
    setSelectedId(id)
    setEditing(false)
    if (id !== DRAFT_PIN_ID) setDraft(null)
  }

  function handleJump(id: string) {
    setSelectedId(id)
    setEditing(false)
    setDraft(null)
    glideTo(id)
  }

  function handlePlace(pos: { x: number; y: number }) {
    setDraft(pos)
    setEditing(false)
    setPlacing(false)
    setSelectedId(DRAFT_PIN_ID)
  }

  function handlePinMoved(id: string, pos: { x: number; y: number }) {
    if (id === DRAFT_PIN_ID) {
      setDraft(pos)
      return
    }
    updateFeature.mutate({ path: { ...path, feature_id: id }, body: { geometry: pos } })
  }

  function toggleType(id: string) {
    setActiveTypes((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function renderPopoverContent(pin: CanvasPin) {
    if (pin.id === DRAFT_PIN_ID) {
      return (
        <PinEditor
          worldId={worldId!}
          mapId={mapId!}
          mode="create"
          draft={draft!}
          otherMaps={otherMaps}
          onDone={() => {
            setDraft(null)
            setSelectedId(null)
          }}
        />
      )
    }
    const raw = rawFeaturesById.get(pin.id)
    if (editing && raw) {
      return (
        <PinEditor
          worldId={worldId!}
          mapId={mapId!}
          mode="edit"
          pin={raw}
          otherMaps={otherMaps}
          onDone={() => {
            setEditing(false)
            setSelectedId(null)
          }}
        />
      )
    }
    const typeName = raw?.entity ? (typesById.get(raw.entity.entity_type_id)?.name ?? null) : null
    return (
      <PinPopover
        pin={pin}
        typeName={typeName}
        buildEntityHref={(p) => `/worlds/${worldId}/entities/${p.entity!.id}`}
        buildPortraitUrl={(mediaId) => mediaThumbUrl(worldId!, mediaId)}
        onOpenMap={openMap}
        editorSlot={
          canEdit ? (
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              Edit pin
            </Button>
          ) : undefined
        }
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
          imageUrl={mapRenderUrl(worldId!, mapId!)}
          pins={canvasPinsWithDraft}
          shapes={canvasShapes}
          selectedId={selectedId}
          onSelect={handleSelect}
          // Task 14 replaces this with real sidebar tool state; until then the
          // "Add pin" toggle is the only thing that leaves 'select'.
          tool={placing ? 'pin' : 'select'}
          onDrawClick={(pt) => handlePlace({ x: pt[0], y: pt[1] })}
          draggable={canEdit}
          onPinMoved={handlePinMoved}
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

      <FindInMap pins={canvasPins} onJump={handleJump} />
      <MapTypeFilter
        types={(types.data ?? []).map((t) => ({ id: t.id, name: t.name }))}
        active={activeTypes}
        onToggle={toggleType}
      />

      <div className="absolute top-4 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-2">
        <MapBreadcrumb trail={trail} currentName={map.data.name} crumbLinkFor={crumbLinkFor} />
        {canEdit && (
          <Button
            variant={placing ? 'danger' : 'primary'}
            size="sm"
            icon={placing ? IconX : IconPlus}
            onClick={() => setPlacing((p) => !p)}
          >
            {placing ? 'Cancel' : 'Add pin'}
          </Button>
        )}
      </div>

      <ZoomControls
        onZoomIn={() => canvasRef.current?.zoomIn()}
        onZoomOut={() => canvasRef.current?.zoomOut()}
        onFit={() => canvasRef.current?.fit()}
        onHome={() => navigate(`/worlds/${worldId}/maps`)}
        homeLabel="All maps"
      />
    </div>
  )
}
