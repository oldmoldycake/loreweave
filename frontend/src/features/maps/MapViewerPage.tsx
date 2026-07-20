import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { IconPlus, IconX } from '@tabler/icons-react'
import {
  getWorldMapOptions,
  listEntityTypesOptions,
  listMapPinsOptions,
  listMapPinsQueryKey,
  listWorldMapsOptions,
  updateMapPinMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, ErrorText, SkeletonShell, useToast } from '../../components/ui'
import { mediaThumbUrl } from '../media/urls'
import { useWorldRole } from '../worlds/useWorldRole'
import { FindInMap } from './FindInMap'
import { MapCanvas, type MapCanvasHandle } from './MapCanvas'
import { toCanvasPins, type CanvasPin } from './mapData'
import { MapTypeFilter } from './MapTypeFilter'
import { PinEditor } from './PinEditor'
import { PinPopover } from './PinPopover'
import { ZoomControls } from '../graph/ZoomControls'
import { mapRenderUrl } from './urls'

type TrailEntry = { id: string; name: string }

// A synthetic pin id for the in-progress "new pin" placement — never a real
// server id, so it can never collide with one. Injected into the pins array
// handed to MapCanvas so the canvas's own popover-anchoring logic (which
// only knows how to anchor to a pin it already has) can position the
// PinEditor at the placed coordinate, same as it would for a real pin.
const DRAFT_PIN_ID = '__draft-pin__'

export default function MapViewerPage() {
  const { worldId, mapId } = useParams()
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const { canEdit } = useWorldRole(worldId)
  const canvasRef = useRef<MapCanvasHandle>(null)
  const deepLinkedRef = useRef(false)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [placing, setPlacing] = useState(false)
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null)
  const [editing, setEditing] = useState(false)
  const [activeTypes, setActiveTypes] = useState<Set<string>>(new Set())

  const path = { world_id: worldId!, map_id: mapId! }

  const map = useQuery({
    ...getWorldMapOptions({ path }),
    refetchInterval: (query) => (query.state.data?.image_status === 'pending' ? 2000 : false),
  })
  const pins = useQuery(listMapPinsOptions({ path }))
  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  const maps = useQuery(listWorldMapsOptions({ path: { world_id: worldId! } }))

  const typesById = useMemo(
    () => new Map((types.data ?? []).map((t) => [t.id, { name: t.name, color: t.color }])),
    [types.data],
  )
  const rawPinsById = useMemo(
    () => new Map((pins.data ?? []).map((p) => [p.id, p])),
    [pins.data],
  )
  const otherMaps = useMemo(
    () => (maps.data ?? []).filter((m) => m.id !== mapId).map((m) => ({ id: m.id, name: m.name })),
    [maps.data, mapId],
  )

  // The type filter only ever hides entity pins (map/label pins have no
  // entity_type_id to match against) — filter the RAW pins before the
  // CanvasPin conversion, since CanvasPin itself doesn't carry the type id.
  const filteredRawPins = useMemo(
    () =>
      (pins.data ?? []).filter(
        (p) => !p.entity || activeTypes.size === 0 || activeTypes.has(p.entity.entity_type_id),
      ),
    [pins.data, activeTypes],
  )
  const canvasPins = useMemo(
    () => toCanvasPins(filteredRawPins, typesById),
    [filteredRawPins, typesById],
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

  const trail: TrailEntry[] = (location.state as { trail?: TrailEntry[] } | null)?.trail ?? []

  function trailUpTo(id: string): TrailEntry[] {
    const idx = trail.findIndex((c) => c.id === id)
    return idx === -1 ? [] : trail.slice(0, idx)
  }

  // One-shot ?pin= deep link: select + glide once the pin is actually in the
  // loaded list, then never again — a background refetch (the pending-image
  // poll, a pin-moved invalidate) must not keep yanking the view back.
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
      if (e.key !== 'Escape') return
      setPlacing(false)
      setDraft(null)
      setSelectedId(null)
      setEditing(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const updatePin = useMutation({
    ...updateMapPinMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: listMapPinsQueryKey({ path }) })
      toast.success('Pin moved')
    },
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
    canvasRef.current?.glideToPin(id)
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
    updatePin.mutate({ path: { ...path, pin_id: id }, body: pos })
  }

  function handleOpenMap(targetId: string) {
    // NOTE (deviation from the task-10 contract's literal `../${targetId}`):
    // this route tree declares `maps` and `maps/:mapId` as SIBLING <Route>
    // elements, not nested ones. React Router's default relative="route"
    // navigation pops one matched *Route element* per "..", not one URL
    // segment — so `navigate('../targetId')` from here resolves against the
    // PARENT route (`/worlds/:worldId`), landing on `/worlds/{worldId}/
    // {targetId}` and 404ing (verified against React Router's resolveTo
    // source via Context7). Every other page in this app navigates with a
    // fully-qualified path for exactly this reason — matching that
    // convention here instead of the brief's relative snippet.
    navigate(`/worlds/${worldId}/maps/${targetId}`, {
      state: { trail: [...trail, { id: mapId!, name: map.data?.name ?? '' }] },
    })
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
    const raw = rawPinsById.get(pin.id)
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
        onOpenMap={handleOpenMap}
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
          selectedId={selectedId}
          onSelect={handleSelect}
          placing={placing}
          onPlace={handlePlace}
          draggable={canEdit}
          onPinMoved={handlePinMoved}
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
        {trail.length > 0 && (
          <nav
            aria-label="Map breadcrumb"
            className="flex items-center gap-1 rounded-full border border-hairline bg-surface px-3 py-1 text-xs shadow-md"
          >
            {trail.map((crumb) => (
              <span key={crumb.id} className="flex items-center gap-1">
                <Link
                  className="text-primary hover:underline"
                  to={`/worlds/${worldId}/maps/${crumb.id}`}
                  state={{ trail: trailUpTo(crumb.id) }}
                >
                  {crumb.name}
                </Link>
                <span aria-hidden className="text-ink-faint">/</span>
              </span>
            ))}
            <span className="text-ink">{map.data.name}</span>
          </nav>
        )}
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
