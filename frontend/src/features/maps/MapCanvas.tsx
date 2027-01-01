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
import { opensMenu } from '../graph/pointer'
import { clusterPins } from './clustering'
import { isDragGesture } from './drawController'
import { FeatureLayer, type DraftShape } from './FeatureLayer'
import { handleAt, hitTestRings, hitTestText, MOVE_THRESHOLD } from './geometry'
import { KEYBOARD_OWNERS } from './keyboard'
import type { CanvasPin, CanvasShape, Pt } from './mapData'

export type MapTool = 'select' | 'pin' | 'region' | 'path' | 'label'

export type MapCanvasHandle = {
  zoomIn(): void
  zoomOut(): void
  fit(): void
  /** Glide to a normalized point. Replaces glideToPin: FindInMap and the
   * ?feature= deep link now target regions and paths too, so the caller
   * resolves the point (a pin's coords, a region's centroid). */
  glideTo(x: number, y: number): void
}

export type DrawGestureContext = { altKey: boolean; scale: number }

/** What the API stores for each kind: a text's point, a line, a region. */
export type ShapeGeometry = { x: number; y: number } | { pts: Pt[] } | { rings: Pt[][] }

export type MapCanvasProps = {
  /** Intrinsic pixel dimensions of the ORIGINAL image — the canvas's world
   * space. Layout never waits on image load. */
  width: number
  height: number
  imageUrl: string
  pins: CanvasPin[]
  /** World-space shapes, painted inside the zoom transform BELOW the pins. */
  shapes: CanvasShape[]
  selectedId: string | null
  onSelect(id: string | null): void
  /** 'select' hit-tests and selects; every other tool reports draw gestures
   * instead. Replaces the old `placing` flag — pin placement is just the pin
   * tool clicking, so one mechanism serves all five tools. */
  tool?: MapTool
  draft?: DraftShape
  onDrawClick?(pt: Pt, ctx: DrawGestureContext): void
  onDrawRun?(pts: Pt[], ctx: DrawGestureContext): void
  onDrawMove?(pt: Pt, ctx: DrawGestureContext): void
  /** A double-click: the shape being drawn is done. */
  onDrawFinish?(): void
  /** Editors: drag a pin, get the drop position (PATCH upstream). */
  draggable?: boolean
  onPinMoved?(id: string, pos: { x: number; y: number }): void
  /** Editors: the selected shape gets handles to drag its corners by, and a
   * selected text can be dragged. The public canvas selects shapes too
   * (clicking a region opens its card), so this must default false — chrome a
   * visitor can't use, not just chrome they shouldn't have. */
  editable?: boolean
  /** Where a corner dragged to `pt` should go, so it can snap to a neighbour. */
  snapCorner?(shapeId: string, pt: Pt, ctx: DrawGestureContext): Pt
  onShapeMoved?(id: string, geometry: ShapeGeometry): void
  /** Popover content for the selected pin; the canvas anchors + positions it. */
  renderPopover?(pin: CanvasPin): ReactNode
}

const SCALE_MIN = 0.02
const SCALE_MAX = 8
const ZOOM_STEP = 1.4
const FIT_PADDING = 48
const GLIDE_SCALE = 1 // glideTo zooms to at least 1:1
const GLIDE_DURATION_MS = 600
/** Labels fade in once the user zooms ~1.4x past the fitted view — the map
 * analog of the graph's near/far semantic zoom. Hover/selection always label. */
const LABEL_FIT_FACTOR = 1.4
const POPOVER_W = 288 // matches Tailwind's `w-72` (18rem @ 16px root)
/** No ref-measuring: a reasonable overflow-safe estimate for typical popover
 * content (title + summary blurb + actions), just enough to decide whether
 * the popover should flip above the pin instead of being cut off at the
 * canvas's bottom edge. */
const POPOVER_EST_H = 240
/** How far below or above a pin's tip its popover starts: clear of the name
 * under it, and of the dot. */
const POPOVER_BELOW = 24
const POPOVER_ABOVE = 22
/** How far from the edge a pin or a cluster has to be to count as in view. */
const PIN_ROOM = 16

/** What to show for a given size of the canvas. */
type View = (w: number, h: number) => ZoomTransform

/** A corner of the selected shape, or the whole of a selected text. */
type Grip = { ringIndex: number; vertexIndex: number } | 'text'

export const MapCanvas = forwardRef<MapCanvasHandle, MapCanvasProps>(function MapCanvas(
  {
    width,
    height,
    imageUrl,
    pins,
    shapes,
    selectedId,
    onSelect,
    tool = 'select',
    draft,
    onDrawClick,
    onDrawRun,
    onDrawMove,
    onDrawFinish,
    draggable = false,
    onPinMoved,
    editable = false,
    snapCorner,
    onShapeMoved,
    renderPopover,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const transformRef = useRef<ZoomTransform>(zoomIdentity)
  const behaviorRef = useRef<ReturnType<typeof zoom<HTMLDivElement, unknown>> | null>(null)
  const fitKRef = useRef(1)
  // What the map was last told to show, to show it again when the canvas
  // changes size. Null once someone has moved the map themselves.
  const viewRef = useRef<View | null>(null)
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
    pointerId: -1,
    moved: false,
    startX: 0,
    startY: 0,
  })

  const drawing = tool !== 'select'
  // d3 binds its zoom filter ONCE, in the [width, height] effect, so reading
  // `drawing` there directly would capture whatever it was on mount. The ref
  // is re-pointed every render instead.
  const drawingRef = useRef(drawing)
  drawingRef.current = drawing
  // Holding Space moves the map while drawing, as in other drawing programs.
  const [spaceHeld, setSpaceHeld] = useState(false)
  const spaceHeldRef = useRef(false)
  spaceHeldRef.current = spaceHeld
  const pointerInsideRef = useRef(false)
  // What has the focus here while another window has the browser's.
  const keptFocusRef = useRef<Element | null>(null)

  // The selected shape being changed by hand: what to show for it instead of
  // the stored one. After the drop it stays until the stored one follows, for
  // the same reason as a pin's `dragPos` above.
  const [reshaped, setReshaped] = useState<{
    id: string
    rings: Pt[][]
    point: Pt | null
    from: CanvasShape
    live: boolean
  } | null>(null)
  const gripRef = useRef<{
    shape: CanvasShape
    grip: Grip
    pointerId: number
    /** From the text's own point to where it was picked up. */
    offset: Pt
    startX: number
    startY: number
    moved: boolean
  } | null>(null)
  const [overGrip, setOverGrip] = useState(false)
  // The browser's `click` at the end of such a drag isn't a click on the map.
  const skipClickRef = useRef(false)
  // Raw pointer trail of a freehand run in progress; simplified by the caller's
  // draw controller on release.
  const runRef = useRef<{
    active: boolean
    moved: boolean
    startX: number
    startY: number
    pts: Pt[]
  }>({ active: false, moved: false, startX: 0, startY: 0, pts: [] })

  // jsdom fallback, same as GraphCanvas.
  function viewportSize(): [number, number] {
    const el = containerRef.current
    return [el?.clientWidth || 800, el?.clientHeight || 600]
  }

  function fitTransform(w: number, h: number): ZoomTransform {
    const rawK = Math.min((w - FIT_PADDING * 2) / width, (h - FIT_PADDING * 2) / height)
    const k = Math.min(1, Math.max(SCALE_MIN, rawK)) // never past 100% on fit
    fitKRef.current = k
    return centredOn(width / 2, height / 2, k)(w, h)
  }

  /** The given point of the image, in its own pixels, in the middle. */
  function centredOn(x: number, y: number, k: number): View {
    return (w, h) => zoomIdentity.translate(w / 2, h / 2).scale(k).translate(-x, -y)
  }

  function scaleAround(t: ZoomTransform, factor: number, center: [number, number]): ZoomTransform {
    const k = Math.min(SCALE_MAX, Math.max(SCALE_MIN, t.k * factor))
    const [wx, wy] = t.invert(center)
    return zoomIdentity.translate(center[0], center[1]).scale(k).translate(-wx, -wy)
  }

  function applyTransform(target: ZoomTransform, glide = motionSafe()) {
    const el = containerRef.current
    const behavior = behaviorRef.current
    if (!el || !behavior) return
    const selection = select(el)
    if (glide) {
      selection.transition().duration(GLIDE_DURATION_MS).call(behavior.transform, target)
    } else {
      selection.call(behavior.transform, target)
    }
  }

  function show(view: View, glide?: boolean) {
    viewRef.current = view
    applyTransform(view(...viewportSize()), glide)
  }

  /** The canvas can't scroll to what gets the keyboard focus, so a pin out of
   * view comes to the middle. At once, as a browser scrolls: a glide zooms out
   * and in again, and on the way the pin could end up in a cluster and lose
   * the focus. */
  function bringIntoView(e: React.FocusEvent, pin: { sx: number; sy: number }) {
    if (!e.target.matches(':focus-visible')) return
    // Back from another window, someone may have moved the map away from it.
    if (e.target === keptFocusRef.current) return
    const [w, h] = viewportSize()
    const [x, y] = transform.invert([pin.sx, pin.sy])
    // Where the map is, or is on its way to.
    const target = viewRef.current?.(w, h) ?? transformRef.current
    const [sx, sy] = target.apply([x, y])
    if (Math.min(sx, sy, w - sx, h - sy) >= PIN_ROOM) return
    show(centredOn(x, y, target.k), false)
  }

  function zoomBy(factor: number) {
    viewRef.current = null
    const [w, h] = viewportSize()
    applyTransform(scaleAround(transformRef.current, factor, [w / 2, h / 2]))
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

  function onImage(clientX: number, clientY: number): boolean {
    const rect = containerRef.current?.getBoundingClientRect()
    const [x, y] = transformRef.current.invert([
      clientX - (rect?.left ?? 0),
      clientY - (rect?.top ?? 0),
    ])
    return x >= 0 && y >= 0 && x <= width && y <= height
  }

  /** The same projection as a tuple — geometry.ts speaks in `Pt`. */
  function toPt(clientX: number, clientY: number): Pt {
    const { x, y } = toNormalized(clientX, clientY)
    return [x, y]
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
      // The popover owns its events: it renders inside this zoom surface, so
      // without the exclusion, dragging to select text in one of its inputs
      // would pan the map out from under it.
      // No containment check needed here, unlike handleBackgroundClick: d3
      // binds a NATIVE listener, and a portaled node on document.body isn't
      // a DOM descendant, so its events never reach this element at all.
      .filter((event: Event) => {
        const target = event.target as Element
        if (target.closest('.map-popover')) return false
        if (event.type === 'wheel') return true
        if (opensMenu(event as MouseEvent)) return false
        // Pins own their mouse events (drag-to-move, click-to-select), but a
        // finger moves the map from there as well. A pen sends touches too,
        // and has picked the pin up by then.
        if (target.closest('.map-pin')) {
          if (event.type !== 'touchstart' || dragState.current.id !== null) return false
        }
        if (gripRef.current) return false // dragging a corner, not the map
        // While a drawing tool is active, a primary-button drag is a freehand
        // trace, not a pan. The middle button or Space still pans.
        if (drawingRef.current) return spaceHeldRef.current || (event as MouseEvent).button === 1
        return true
      })
      .on('zoom', (e: { transform: ZoomTransform; sourceEvent: Event | null }) => {
        if (e.sourceEvent) viewRef.current = null
        transformRef.current = e.transform
        setTransform(e.transform)
      })
    sel.call(behavior)
    behaviorRef.current = behavior

    // A touch stays with the element it began on. If that's a pin that goes
    // into a cluster during a pinch, its events no longer come by here, and
    // the pinch would stop halfway.
    const passOn = (e: TouchEvent) => {
      if ((e.target as Element).isConnected) return
      const changedTouches = [...e.changedTouches]
      el.dispatchEvent(new TouchEvent(e.type, { changedTouches, cancelable: true }))
    }
    const follow = ({ target }: TouchEvent) => {
      for (const type of ['touchmove', 'touchend', 'touchcancel'] as const)
        (target as Element).addEventListener(type, passOn as EventListener)
    }
    // Before d3, which lets no other listener have the event.
    el.addEventListener('touchstart', follow, { capture: true, passive: true })

    // Start fitted — synchronous, no transition (same rationale as the
    // graph's one-time initial pan).
    let [w, h] = viewportSize()
    viewRef.current = fitTransform
    sel.call(behavior.transform, fitTransform(w, h))

    // The canvas changes size with the window, and with the tools next to it,
    // which also come in a moment after the map. Show the same thing again, or
    // keep the middle in the middle.
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            const [nextW, nextH] = viewportSize()
            if (nextW === w && nextH === h) return
            const { x, y, k } = transformRef.current
            const moved = zoomIdentity.translate(x + (nextW - w) / 2, y + (nextH - h) / 2).scale(k)
            ;[w, h] = [nextW, nextH]
            fitTransform(w, h) // for the zoom at which names appear
            sel.interrupt().call(behavior.transform, viewRef.current?.(w, h) ?? moved)
          })
    observer?.observe(el)
    return () => {
      observer?.disconnect()
      el.removeEventListener('touchstart', follow, { capture: true })
      sel.on('.zoom', null)
    }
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

  // The same handoff for a reshaped shape: any new version of it will do.
  useEffect(() => {
    if (!reshaped || reshaped.live) return
    if (shapes.find((shape) => shape.id === reshaped.id) !== reshaped.from) setReshaped(null)
  }, [shapes, reshaped])

  useEffect(() => {
    if (!drawing) return
    function onKey(e: KeyboardEvent) {
      if (e.key !== ' ') return
      if (e.type === 'keydown') {
        // Only over the map: everywhere else Space presses the focused button.
        if (!pointerInsideRef.current) return
        if (e.target instanceof HTMLElement && e.target.closest(KEYBOARD_OWNERS)) return
      } else if (!spaceHeldRef.current) return
      e.preventDefault()
      setSpaceHeld(e.type === 'keydown')
    }
    const release = () => setSpaceHeld(false)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', release)
      release()
    }
  }, [drawing])

  useImperativeHandle(ref, () => ({
    zoomIn: () => zoomBy(ZOOM_STEP),
    zoomOut: () => zoomBy(1 / ZOOM_STEP),
    fit: () => show(fitTransform),
    glideTo(x: number, y: number) {
      const k = Math.min(SCALE_MAX, Math.max(transformRef.current.k, GLIDE_SCALE))
      show(centredOn(x * width, y * height, k))
    },
  }))

  /** The part of the selected shape that can be picked up here. */
  function gripAt(pt: Pt): { shape: CanvasShape; grip: Grip } | null {
    if (!editable || drawing) return null
    const shape = shapes.find((s) => s.id === selectedId)
    if (!shape) return null
    const view = { width, height, scale: transformRef.current.k }
    if (shape.kind === 'label') return hitTestText(pt, shape, view) ? { shape, grip: 'text' } : null
    const corner = handleAt(pt, shape.rings, view)
    return corner && { shape, grip: corner }
  }

  /** The held shape with its corner, or its text, where the pointer is. */
  function reshapeTo(clientX: number, clientY: number, altKey: boolean) {
    const { shape, grip, offset } = gripRef.current!
    const pt = toPt(clientX, clientY)
    if (grip === 'text') {
      const within = (n: number) => Math.min(1, Math.max(0, n))
      return { rings: shape.rings, point: [within(pt[0] - offset[0]), within(pt[1] - offset[1])] as Pt }
    }
    const corner = snapCorner?.(shape.id, pt, { altKey, scale: transformRef.current.k }) ?? pt
    const rings = shape.rings.map((ring, r) =>
      r === grip.ringIndex ? ring.map((p, v) => (v === grip.vertexIndex ? corner : p)) : ring,
    )
    return { rings, point: shape.point }
  }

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
    // While a drawing tool is active a pin is just scenery: its marker is
    // SCREEN-space and covers real map area when zoomed out, so refusing the
    // click there would make the populated part of the map undrawable. The
    // popover still swallows clicks — it is a form, not scenery.
    if (target.closest('.map-popover')) return
    if (!drawing && target.closest('.map-pin')) return
    if (skipClickRef.current) {
      skipClickRef.current = false
      return
    }
    const pt = toPt(e.clientX, e.clientY)
    const ctx = { altKey: e.altKey, scale: transformRef.current.k }
    if (drawing) {
      // A drag already reported itself as a run on pointerup; the browser fires
      // click on the same gesture, and it must not also drop a vertex.
      if (runRef.current.moved) {
        runRef.current.moved = false
        return
      }
      if (spaceHeld) return
      // The second click of a double-click. The first one has placed a corner.
      if (e.detail > 1) {
        onDrawFinish?.()
        return
      }
      // A border may run off the map, and stops at its edge. A pin or a text
      // that was put next to the map is a slip.
      if ((tool === 'pin' || tool === 'label') && !onImage(e.clientX, e.clientY)) return
      onDrawClick?.(pt, ctx)
      return
    }
    // Front-to-back cycling through whatever sits under the pointer. Shapes
    // arrive in paint order (back first), so reverse to test the topmost first;
    // clicking again steps one layer down and wraps. The group tree is the
    // deterministic path when this gets tiresome.
    const view = { width, height, scale: transformRef.current.k }
    const hits = shapes
      .filter((shape) =>
        shape.kind === 'label'
          ? hitTestText(pt, shape, view)
          : hitTestRings(pt, shape.rings, shape.kind === 'region', view),
      )
      .reverse()
    if (hits.length > 0) {
      const current = hits.findIndex((shape) => shape.id === selectedId)
      onSelect(hits[(current + 1) % hits.length].id)
      return
    }
    onSelect(null)
  }

  function handleSurfacePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    // Only the primary button draws. A right-click opens the context menu and
    // the middle button moves the map; either would otherwise capture the
    // pointer and commit a trail the user never intended.
    if (e.button !== 0) return
    skipClickRef.current = false
    const target = e.target as Element
    if (target.closest('.map-popover')) return
    if (!drawing) {
      // A finger moves the map, wherever it lands: on a phone there's no
      // telling that it was on a corner, and no form to put it back in.
      if (target.closest('.map-pin') || e.pointerType === 'touch' || opensMenu(e)) return
      const pt = toPt(e.clientX, e.clientY)
      const held = gripAt(pt)
      if (!held) return
      e.currentTarget.setPointerCapture?.(e.pointerId)
      const point = held.shape.point ?? pt
      gripRef.current = {
        ...held,
        pointerId: e.pointerId,
        offset: [pt[0] - point[0], pt[1] - point[1]],
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
      }
      return
    }
    if (spaceHeld) return
    // Capture, same as a pin drag: a trace that wanders off the canvas edge
    // still lands its pointerup here, so the run commits instead of stranding.
    e.currentTarget.setPointerCapture?.(e.pointerId)
    runRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      pts: [toPt(e.clientX, e.clientY)],
    }
  }

  function handleSurfacePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    pointerInsideRef.current = true
    const held = gripRef.current
    if (held) {
      if (e.pointerId !== held.pointerId) return
      if (!held.moved && !isDragGesture(held.startX, held.startY, e.clientX, e.clientY)) return
      held.moved = true
      setReshaped({
        id: held.shape.id,
        ...reshapeTo(e.clientX, e.clientY, e.altKey),
        from: held.shape,
        live: true,
      })
      return
    }
    if (!drawing) {
      const onPin = (e.target as Element).closest('.map-pin, .map-popover') !== null
      setOverGrip(!onPin && gripAt(toPt(e.clientX, e.clientY)) !== null)
      return
    }
    const ctx = { altKey: e.altKey, scale: transformRef.current.k }
    const state = runRef.current
    if (!state.active) {
      onDrawMove?.(toPt(e.clientX, e.clientY), ctx) // snap preview while hovering
      return
    }
    if (!state.moved && !isDragGesture(state.startX, state.startY, e.clientX, e.clientY)) return
    state.moved = true
    state.pts.push(toPt(e.clientX, e.clientY))
  }

  function handleSurfacePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const held = gripRef.current
    if (held) {
      if (e.pointerId !== held.pointerId) return
      // A plain click on a text still goes through, to what's under it.
      skipClickRef.current = held.moved || held.grip !== 'text'
      if (held.moved) {
        const { rings, point } = reshapeTo(e.clientX, e.clientY, e.altKey)
        const { id, kind } = held.shape
        setReshaped({ id, rings, point, from: held.shape, live: false })
        onShapeMoved?.(
          id,
          kind === 'region' ? { rings } : kind === 'path' ? { pts: rings[0] } : { x: point![0], y: point![1] },
        )
      }
      gripRef.current = null
      return
    }
    const state = runRef.current
    if (!drawing || !state.active) return
    state.active = false
    if (!state.moved) return // a click; handleBackgroundClick will place a vertex
    onDrawRun?.(state.pts, { altKey: e.altKey, scale: transformRef.current.k })
  }

  /** Gives up the stroke, the corner or the pin in hand; a corner or a pin
   * goes back to where it was. For a pointer that the system takes away, and
   * before every press:
   *  - a release can get lost, and a later one would then draw or save what
   *    the pointer passed in the meantime;
   *  - a drag with a pen need not end in a click, which is what clears
   *    `moved`, and the next tap would be taken for that click;
   *  - a second finger means the map, not what the first pointer holds. */
  function letGo() {
    runRef.current = { active: false, moved: false, startX: 0, startY: 0, pts: [] }
    gripRef.current = null
    setReshaped((prev) => (prev?.live ? null : prev))
    dragState.current = { id: null, pointerId: -1, moved: false, startX: 0, startY: 0 }
    setDragPos((prev) => (prev?.live ? null : prev))
  }

  /** A pointer was taken away: by the system, or by the menu that a right-click
   * opens in the middle of a drag. That ends what this pointer holds, not what
   * another one does. The browser reports the second after every release too,
   * and by then nothing is held. */
  function handlePointerLost(e: React.PointerEvent<HTMLDivElement>) {
    const held = gripRef.current ?? (dragState.current.id === null ? null : dragState.current)
    if (held ? held.pointerId === e.pointerId : e.type === 'pointercancel') letGo()
  }

  function handlePinPointerDown(id: string, e: React.PointerEvent<HTMLButtonElement>) {
    // Scenery while drawing, same as handlePinClick: never arm the drag, so
    // the gesture falls through to handleSurfacePointerDown instead — a pin
    // must not be draggable out from under a stroke traced through it.
    if (drawing) return
    if (!draggable) return
    // Only the primary button, as in handleSurfacePointerDown. And no finger:
    // it moves the map, wherever it lands.
    if (e.button !== 0 || opensMenu(e) || e.pointerType === 'touch') return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dragState.current = {
      id,
      pointerId: e.pointerId,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
    }
  }

  function handlePinPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const state = dragState.current
    if (!draggable || state.id === null || e.pointerId !== state.pointerId) return
    if (Math.hypot(e.clientX - state.startX, e.clientY - state.startY) > MOVE_THRESHOLD) {
      state.moved = true
      // Same projection the drop uses, so the marker under the pointer and the
      // eventual PATCH body agree by construction.
      setDragPos({ id: state.id, ...toNormalized(e.clientX, e.clientY), live: true })
    }
  }

  function handlePinPointerUp(id: string, e: React.PointerEvent<HTMLButtonElement>) {
    const state = dragState.current
    if (e.pointerId !== state.pointerId) return // a finger that was there before the drag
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

  function handlePinClick(id: string, e: React.MouseEvent) {
    if (drawing) return // the vertex was handled by handleBackgroundClick
    if (e.detail > 1) return // a double-click would select it and let go again
    const state = dragState.current
    // With a pin still in hand, it's the tap of another finger.
    if (state.moved && state.id === null) {
      state.moved = false
      return // drop, not a click
    }
    onSelect(id === selectedId ? null : id)
  }

  const { x: tx, y: ty, k } = transform
  const showLabels = k >= fitKRef.current * LABEL_FIT_FACTOR
  // In screen pixels, but from the corner of the picture: moving the map then
  // leaves the clusters as they are. A pin that went into one as it came into
  // view would lose the focus.
  const placedPins = pins.map((pin) => {
    // The dragged pin projects from its live pointer position, not its stale
    // stored one, so it renders under the cursor mid-drag.
    const src = dragPos && pin.id === dragPos.id ? dragPos : pin
    // In a cluster it would lose its button, and with it the pointer.
    const alone = pin.id === dragPos?.id
    return { ...pin, alone, sx: k * src.x * width, sy: k * src.y * height }
  })
  const onScreen = <T extends { sx: number; sy: number }>(item: T): T => ({
    ...item,
    sx: tx + item.sx,
    sy: ty + item.sy,
  })
  // The selected pin never clusters away (its popover is open).
  const grouped = clusterPins(placedPins.filter((p) => p.id !== selectedId))
  const clusters = grouped.clusters.map(onScreen)
  const selected = placedPins.find((p) => p.id === selectedId)
  const selectedPin = selected ? onScreen(selected) : null
  const singles = grouped.singles.map(onScreen)
  const visiblePins = selectedPin ? [...singles, selectedPin] : singles

  function zoomIntoCluster(memberIds: string[]) {
    const members = pins.filter((p) => memberIds.includes(p.id))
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
    show(centredOn((minX + maxX) / 2, (minY + maxY) / 2, targetK))
  }

  const shownShapes = reshaped
    ? shapes.map((shape) =>
        shape.id === reshaped.id ? { ...shape, rings: reshaped.rings, point: reshaped.point } : shape,
      )
    : shapes
  const cursor = reshaped?.live
    ? 'cursor-grabbing'
    : drawing
      ? spaceHeld
        ? 'cursor-grab'
        : 'cursor-crosshair'
      : overGrip
        ? 'cursor-grab'
        : ''

  return (
    // The zoom surface: a plain div, so pins/popovers are ordinary DOM. `clip`,
    // because a browser scrolls what is merely `hidden` to the focused pin, and
    // every click would then land next to where it was made.
    <div
      ref={containerRef}
      className={`relative h-full w-full touch-none overflow-clip bg-ground ${cursor}`}
      data-testid="map-canvas"
      onClick={handleBackgroundClick}
      onPointerDownCapture={letGo}
      onPointerDown={handleSurfacePointerDown}
      onPointerMove={handleSurfacePointerMove}
      onPointerUp={handleSurfacePointerUp}
      onPointerCancel={handlePointerLost}
      onLostPointerCapture={handlePointerLost}
      onPointerLeave={() => {
        pointerInsideRef.current = false
      }}
      onBlur={(e) => {
        keptFocusRef.current = document.activeElement === e.target ? e.target : null
      }}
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
        {/* World-space shape layer: regions/paths/labels pan and scale with
            the art, under the screen-space pins below. */}
        <FeatureLayer
          width={width}
          height={height}
          scale={k}
          shapes={shownShapes}
          selectedId={selectedId}
          draft={draft}
          editable={editable}
        />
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
            onClick={(e) => handlePinClick(pin.id, e)}
            onFocus={(e) => bringIntoView(e, pin)}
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
          onFocus={(e) => bringIntoView(e, cluster)}
        >
          {cluster.count}
        </button>
      ))}
      {selectedPin && renderPopover && (() => {
        const [vw, vh] = viewportSize()
        // Flip above the pin when the estimated popover height would run
        // past the canvas's bottom edge (cut off otherwise) — see
        // POPOVER_EST_H above.
        const flipped = selectedPin.sy + POPOVER_BELOW + POPOVER_EST_H > vh
        return (
          <div
            role="dialog"
            aria-label={selectedPin.name}
            data-flipped={flipped ? 'true' : undefined}
            className="map-popover absolute z-20 w-72 max-w-[calc(100%-1rem)]"
            style={{
              left: Math.min(Math.max(selectedPin.sx, 8), vw - POPOVER_W - 8),
              top: selectedPin.sy + (flipped ? -POPOVER_ABOVE : POPOVER_BELOW),
              transform: flipped ? 'translateY(-100%)' : undefined,
            }}
            onFocus={(e) => bringIntoView(e, selectedPin)}
          >
            {renderPopover(selectedPin)}
          </div>
        )
      })()}
    </div>
  )
})
