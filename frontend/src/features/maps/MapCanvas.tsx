import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { select } from 'd3-selection'
import { zoom, zoomIdentity, type ZoomTransform } from 'd3-zoom'
import 'd3-transition' // side effect: patches Selection.prototype.transition
import { IconPhotoOff } from '@tabler/icons-react'
import { EmptyState } from '../../components/ui'
import { motionSafe } from '../graph/graphStyles'
import { clusterPins } from './clustering'
import type { CanvasPin } from './mapData'

export type MapCanvasHandle = {
  zoomIn(): void
  zoomOut(): void
  fit(): void
  glideToPin(pinId: string): void
}

export type MapCanvasProps = {
  /** Intrinsic pixel dimensions of the ORIGINAL image — the canvas's world
   * space. Layout never waits on image load. */
  width: number
  height: number
  imageUrl: string
  pins: CanvasPin[]
  selectedId: string | null
  onSelect(id: string | null): void
  /** Placement mode: crosshair cursor; background click reports normalized
   * coords instead of clearing the selection. */
  placing?: boolean
  onPlace?(pos: { x: number; y: number }): void
  /** Editors: drag a pin, get the drop position (PATCH upstream). */
  draggable?: boolean
  onPinMoved?(id: string, pos: { x: number; y: number }): void
  /** Popover content for the selected pin; the canvas anchors + positions it. */
  renderPopover?(pin: CanvasPin): ReactNode
}

const SCALE_MIN = 0.02
const SCALE_MAX = 8
const ZOOM_STEP = 1.4
const FIT_PADDING = 48
const GLIDE_SCALE = 1 // glideToPin zooms to at least 1:1
const GLIDE_DURATION_MS = 600
/** Labels fade in once the user zooms ~1.4x past the fitted view — the map
 * analog of the graph's near/far semantic zoom. Hover/selection always label. */
const LABEL_FIT_FACTOR = 1.4
const MOVE_THRESHOLD = 3
const POPOVER_W = 288 // matches Tailwind's `w-72` (18rem @ 16px root)
/** No ref-measuring: a reasonable overflow-safe estimate for typical popover
 * content (title + summary blurb + actions), just enough to decide whether
 * the popover should flip above the pin instead of clipping under the
 * canvas's `overflow-hidden` bottom edge. */
const POPOVER_EST_H = 240

export const MapCanvas = forwardRef<MapCanvasHandle, MapCanvasProps>(function MapCanvas(
  {
    width,
    height,
    imageUrl,
    pins,
    selectedId,
    onSelect,
    placing = false,
    onPlace,
    draggable = false,
    onPinMoved,
    renderPopover,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const transformRef = useRef<ZoomTransform>(zoomIdentity)
  const behaviorRef = useRef<ReturnType<typeof zoom<HTMLDivElement, unknown>> | null>(null)
  const fitKRef = useRef(1)
  const [transform, setTransform] = useState<ZoomTransform>(zoomIdentity)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [imageFailed, setImageFailed] = useState(false)
  // Live pointer position (normalized [0,1]) of the pin being dragged, so the
  // held marker tracks the cursor every frame — the map analog of the graph's
  // drag.move live-follow. Null when no drag is in flight.
  //
  // `live: false` is the post-drop handoff: the parent's optimistic cache
  // patch runs in an async onMutate, so it can never land in the same render
  // flush as pointerup — clearing here immediately would paint the pin back
  // at its stale stored position for that gap (a visible snap-back flicker).
  // Instead the drop position keeps authority until the model's coords first
  // move off their at-drop values (fromX/fromY): the optimistic land releases
  // it invisibly, an error rollback releases it with a visible revert.
  const [dragPos, setDragPos] = useState<
    | { id: string; x: number; y: number; live: true }
    | { id: string; x: number; y: number; live: false; fromX: number; fromY: number }
    | null
  >(null)
  const dragState = useRef({
    id: null as string | null,
    moved: false,
    startX: 0,
    startY: 0,
  })

  // jsdom fallback, same as GraphCanvas.
  function viewportSize(): [number, number] {
    const el = containerRef.current
    return [el?.clientWidth || 800, el?.clientHeight || 600]
  }

  function fitTransform(): ZoomTransform {
    const [w, h] = viewportSize()
    const rawK = Math.min((w - FIT_PADDING * 2) / width, (h - FIT_PADDING * 2) / height)
    const k = Math.min(1, Math.max(SCALE_MIN, rawK)) // never past 100% on fit
    fitKRef.current = k
    return zoomIdentity
      .translate(w / 2, h / 2)
      .scale(k)
      .translate(-width / 2, -height / 2)
  }

  function scaleAround(t: ZoomTransform, factor: number, center: [number, number]): ZoomTransform {
    const k = Math.min(SCALE_MAX, Math.max(SCALE_MIN, t.k * factor))
    const [wx, wy] = t.invert(center)
    return zoomIdentity.translate(center[0], center[1]).scale(k).translate(-wx, -wy)
  }

  function applyTransform(target: ZoomTransform) {
    const el = containerRef.current
    const behavior = behaviorRef.current
    if (!el || !behavior) return
    const selection = select(el)
    if (motionSafe()) {
      selection.transition().duration(GLIDE_DURATION_MS).call(behavior.transform, target)
    } else {
      selection.call(behavior.transform, target)
    }
  }

  /** Client coords -> normalized image coords, clamped to [0,1]. */
  function toNormalized(clientX: number, clientY: number): { x: number; y: number } {
    const rect = containerRef.current?.getBoundingClientRect()
    const { x: tx, y: ty, k } = transformRef.current
    const px = (clientX - (rect?.left ?? 0) - tx) / k
    const py = (clientY - (rect?.top ?? 0) - ty) / k
    return {
      x: Math.min(1, Math.max(0, px / width)),
      y: Math.min(1, Math.max(0, py / height)),
    }
  }

  useEffect(() => {
    const el = containerRef.current!
    const sel = select(el)
    const pad = Math.max(width, height) * 0.5
    const behavior = zoom<HTMLDivElement, unknown>()
      .scaleExtent([SCALE_MIN, SCALE_MAX])
      .translateExtent([
        [-pad, -pad],
        [width + pad, height + pad],
      ])
      .extent((): [[number, number], [number, number]] => {
        const [w, h] = viewportSize()
        return [
          [0, 0],
          [w, h],
        ]
      })
      // Pin buttons own their pointer events (drag-to-move, click-to-select),
      // and so does the popover: it renders inside this zoom surface, so
      // without the exclusion, dragging to select text in one of its inputs
      // would pan the map out from under it.
      // No containment check needed here, unlike handleBackgroundClick: d3
      // binds a NATIVE listener, and a portaled node on document.body isn't
      // a DOM descendant, so its events never reach this element at all.
      .filter(
        (event: Event) => !(event.target as Element).closest('.map-pin, .map-popover'),
      )
      .on('zoom', (e: { transform: ZoomTransform }) => {
        transformRef.current = e.transform
        setTransform(e.transform)
      })
    sel.call(behavior)
    behaviorRef.current = behavior
    // Start fitted — synchronous, no transition (same rationale as the
    // graph's one-time initial pan).
    sel.call(behavior.transform, fitTransform())
    return () => void sel.on('.zoom', null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height])

  // A canvas pointed at a new image should start clean — otherwise a prior
  // image's load failure sticks around (as the "unavailable" placeholder)
  // even once a working `imageUrl` replaces it.
  useEffect(() => {
    setImageFailed(false)
  }, [imageUrl])

  // Release the post-drop handoff once the model catches up: the first time
  // the dropped pin's stored coords move off their at-drop snapshot (or the
  // pin vanishes), hand rendering authority back to the model. The optimistic
  // patch sets them to the drop coords (release is invisible); a rollback
  // restores the originals via the same path (the revert is visible, as a
  // failed move should be).
  useEffect(() => {
    if (!dragPos || dragPos.live) return
    const pin = pins.find((p) => p.id === dragPos.id)
    if (!pin || pin.x !== dragPos.fromX || pin.y !== dragPos.fromY) setDragPos(null)
  }, [pins, dragPos])

  useImperativeHandle(ref, () => ({
    zoomIn() {
      const [w, h] = viewportSize()
      applyTransform(scaleAround(transformRef.current, ZOOM_STEP, [w / 2, h / 2]))
    },
    zoomOut() {
      const [w, h] = viewportSize()
      applyTransform(scaleAround(transformRef.current, 1 / ZOOM_STEP, [w / 2, h / 2]))
    },
    fit() {
      applyTransform(fitTransform())
    },
    glideToPin(pinId: string) {
      const pin = pins.find((p) => p.id === pinId)
      if (!pin) return
      const [w, h] = viewportSize()
      const k = Math.min(SCALE_MAX, Math.max(transformRef.current.k, GLIDE_SCALE))
      applyTransform(
        zoomIdentity
          .translate(w / 2, h / 2)
          .scale(k)
          .translate(-pin.x * width, -pin.y * height),
      )
    },
  }))

  function handleBackgroundClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as Element
    // Only a click on the map surface itself is a background click. Two
    // things bubble to this handler without being that:
    //  - the popover, which renders inside this container (focusing a field
    //    in the pin editor must not dismiss the editor, draft pin and all);
    //  - portaled UI such as Base UI Select dropdowns (the editor's map-link
    //    and entity-type pickers), which escape this DOM subtree onto
    //    document.body but still bubble through the React tree — so they
    //    fail an ancestor-class test and have to be caught by containment.
    if (!containerRef.current?.contains(target)) return
    if (target.closest('.map-pin, .map-popover')) return
    if (placing && onPlace) {
      onPlace(toNormalized(e.clientX, e.clientY))
      return
    }
    onSelect(null)
  }

  function handlePinPointerDown(id: string, e: React.PointerEvent<HTMLButtonElement>) {
    if (!draggable) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dragState.current = { id, moved: false, startX: e.clientX, startY: e.clientY }
  }

  function handlePinPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const state = dragState.current
    if (!draggable || state.id === null) return
    if (Math.hypot(e.clientX - state.startX, e.clientY - state.startY) > MOVE_THRESHOLD) {
      state.moved = true
      // Same projection the drop uses, so the marker under the pointer and the
      // eventual PATCH body agree by construction.
      setDragPos({ id: state.id, ...toNormalized(e.clientX, e.clientY), live: true })
    }
  }

  function handlePinPointerUp(id: string, e: React.PointerEvent<HTMLButtonElement>) {
    const state = dragState.current
    if (draggable && state.id === id && state.moved) {
      const pos = toNormalized(e.clientX, e.clientY)
      onPinMoved?.(id, pos)
      // Enter the handoff (see dragPos above): drop the lift right away
      // (live: false) but keep projecting from the drop position until the
      // model catches up. Snapshot the model's current coords so the release
      // effect can tell "caught up / rolled back" from "not yet".
      const model = pins.find((p) => p.id === id)
      setDragPos(
        model ? { id, x: pos.x, y: pos.y, live: false, fromX: model.x, fromY: model.y } : null,
      )
    }
    // Deliberately NOT resetting `moved` here: the browser's `click` event
    // fires on this same button right after pointerup, and handlePinClick
    // below needs to see whether this gesture was a drag. Clearing `moved`
    // is handlePinClick's job, once it has actually consulted it — see
    // GraphCanvas's handleNodeClick for the identical split.
    dragState.current = { ...state, id: null }
  }

  function handlePinClick(id: string) {
    const state = dragState.current
    if (state.moved) {
      state.moved = false
      return // drop, not a click
    }
    onSelect(id === selectedId ? null : id)
  }

  const { x: tx, y: ty, k } = transform
  const showLabels = k >= fitKRef.current * LABEL_FIT_FACTOR
  const screenPins = pins.map((pin) => {
    // The dragged pin projects from its live pointer position, not its stale
    // stored one, so it renders under the cursor mid-drag.
    const src = dragPos && pin.id === dragPos.id ? dragPos : pin
    return {
      ...pin,
      sx: tx + k * src.x * width,
      sy: ty + k * src.y * height,
    }
  })
  // The selected pin never clusters away (its popover is open).
  const clusterable = screenPins.filter((p) => p.id !== selectedId)
  const { singles, clusters } = clusterPins(clusterable)
  const visiblePins = selectedId
    ? [...singles, ...screenPins.filter((p) => p.id === selectedId)]
    : singles
  const selectedPin = screenPins.find((p) => p.id === selectedId) ?? null

  function zoomIntoCluster(memberIds: string[]) {
    const members = screenPins.filter((p) => memberIds.includes(p.id))
    if (members.length === 0) return
    const xs = members.map((p) => p.x * width)
    const ys = members.map((p) => p.y * height)
    const [minX, maxX] = [Math.min(...xs), Math.max(...xs)]
    const [minY, maxY] = [Math.min(...ys), Math.max(...ys)]
    const [w, h] = viewportSize()
    const boundsW = Math.max(maxX - minX, 1)
    const boundsH = Math.max(maxY - minY, 1)
    const targetK = Math.min(
      SCALE_MAX,
      Math.max(transformRef.current.k * ZOOM_STEP, Math.min((w * 0.6) / boundsW, (h * 0.6) / boundsH)),
    )
    applyTransform(
      zoomIdentity
        .translate(w / 2, h / 2)
        .scale(targetK)
        .translate(-(minX + maxX) / 2, -(minY + maxY) / 2),
    )
  }

  return (
    // The zoom surface: a plain div, so pins/popovers are ordinary DOM.
    <div
      ref={containerRef}
      className={`relative h-full w-full touch-none overflow-hidden bg-ground ${placing ? 'cursor-crosshair' : ''}`}
      data-testid="map-canvas"
      onClick={handleBackgroundClick}
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{ transform: `translate(${tx}px, ${ty}px) scale(${k})` }}
      >
        {imageFailed ? (
          // Keep the intrinsic-dimension, flex-centering wrapper so the panel
          // sits centered in the image's footprint and this region's zoom/pan
          // behavior is unchanged; the EmptyState primitive carries the
          // canonical dashed-frame + icon treatment.
          <div className="flex items-center justify-center" style={{ width, height }}>
            <EmptyState icon={IconPhotoOff} className="max-w-sm bg-surface">
              Map image unavailable
            </EmptyState>
          </div>
        ) : (
          <img
            src={imageUrl}
            alt=""
            draggable={false}
            width={width}
            height={height}
            style={{ width, height, maxWidth: 'none' }}
            className="select-none"
            onError={() => setImageFailed(true)}
          />
        )}
      </div>
      {/* Screen-space pin layer: markers never scale with zoom. */}
      {visiblePins.map((pin) => {
        const active = pin.id === selectedId || pin.id === hoveredId
        const held = dragPos?.live === true && pin.id === dragPos.id
        // Draggable-but-idle pins advertise the grab (cursor-grab); the pin
        // being dragged shows cursor-grabbing.
        const cursor = draggable ? (held ? 'cursor-grabbing' : 'cursor-grab') : ''
        // Held pins "lift" harder than the selected/hover state (scale-125):
        // a stronger scale plus a deeper shadow, riding the marker's existing
        // transition so reduced-motion users get an instant, un-animated bump.
        const lift = held ? 'scale-[1.4] shadow-lg' : `${active ? 'scale-125' : ''} shadow`
        return (
          <button
            key={pin.id}
            type="button"
            aria-label={pin.name}
            data-pin-id={pin.id}
            // -translate-y-3.5 (the dot's h-3.5), NOT -translate-y-full: the
            // anchor must be the DOT's tip so that revealing the label grows
            // the button's box DOWNWARD, past the anchor. A dropped pin
            // leaves the pointer resting exactly at the anchor, and with a
            // full-height anchor the label toggling sr-only re-arranged the
            // box across that point — Chromium's hover recompute then flips
            // containment every frame (enter/leave storm ≈30Hz), strobing
            // the label + hover scale. Hover may only ever ADD hit area
            // below/around the anchor; keep the two classes in lockstep with
            // the dot size.
            className={`map-pin group absolute z-10 -translate-x-1/2 -translate-y-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${cursor}`}
            style={{ left: pin.sx, top: pin.sy }}
            onPointerDown={(e) => handlePinPointerDown(pin.id, e)}
            onPointerMove={handlePinPointerMove}
            onPointerUp={(e) => handlePinPointerUp(pin.id, e)}
            onClick={() => handlePinClick(pin.id)}
            onMouseEnter={() => setHoveredId(pin.id)}
            onMouseLeave={() => setHoveredId(null)}
          >
            <span className="flex flex-col items-center">
              <span
                className={`block h-3.5 w-3.5 rounded-full border-2 border-surface transition-transform motion-reduce:transition-none ${lift} ${pin.hidden ? 'opacity-60' : ''}`}
                style={{ backgroundColor: pin.color }}
                aria-hidden
              />
              <span
                className={`mt-0.5 max-w-40 truncate rounded bg-ground/80 px-1 text-xs text-ink ${
                  showLabels || active ? '' : 'sr-only'
                }`}
              >
                {pin.name}
              </span>
            </span>
          </button>
        )
      })}
      {clusters.map((cluster) => (
        <button
          key={cluster.key}
          type="button"
          aria-label={`${cluster.count} pins`}
          className="map-pin absolute z-10 flex h-8 min-w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-hairline bg-surface px-1.5 text-xs font-semibold text-ink shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          style={{ left: cluster.sx, top: cluster.sy }}
          onClick={() => zoomIntoCluster(cluster.memberIds)}
        >
          {cluster.count}
        </button>
      ))}
      {selectedPin && renderPopover && (() => {
        const [vw, vh] = viewportSize()
        // Flip above the pin when the estimated popover height would run
        // past the canvas's bottom edge (clipped invisible under
        // overflow-hidden otherwise) — see POPOVER_EST_H above.
        const flipped = selectedPin.sy + 8 + POPOVER_EST_H > vh
        return (
          <div
            role="dialog"
            aria-label={selectedPin.name}
            data-flipped={flipped ? 'true' : undefined}
            className="map-popover absolute z-20 w-72 max-w-[calc(100%-1rem)]"
            style={{
              left: Math.min(Math.max(selectedPin.sx, 8), vw - POPOVER_W - 8),
              top: flipped ? selectedPin.sy - 8 : selectedPin.sy + 8,
              transform: flipped ? 'translateY(-100%)' : undefined,
            }}
          >
            {renderPopover(selectedPin)}
          </div>
        )
      })()}
    </div>
  )
})
