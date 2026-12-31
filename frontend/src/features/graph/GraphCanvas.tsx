import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { select } from 'd3-selection'
import { zoom, zoomIdentity, type ZoomTransform } from 'd3-zoom'
import 'd3-transition' // side effect: patches Selection.prototype.transition
import { resolvePortraitUrl } from './graphData'
import { LABELED_DOT_COUNT, ZOOM_FAR, ZOOM_NEAR, edgeLabelStyle, motionSafe, nodeRadius } from './graphStyles'
import { computeVisibleLabels, type LabelPlacement } from './labelLayout'
import { opensMenu } from './pointer'
import type { PositionedEdge, SimNode } from './useSimulation'

export type GraphCanvasProps = {
  /** Only required by the private worldId-keyed buildMediaUrl fallback —
   * omit when buildMediaUrl is supplied (public composition has no
   * :worldId route param at all). */
  worldId?: string
  nodes: SimNode[]
  edges: PositionedEdge[]
  drag: { start(id: string): void; move(id: string, x: number, y: number): void; end(id: string): void }
  selectedId: string | null
  onSelect: (id: string | null) => void
  onExpand: (id: string) => void
  /** Portrait URL override — public callers stream media from
   * `/api/public/{worldSlug}/media/...` instead of the private
   * `/api/worlds/{worldId}/media/...` route. Defaults to the private
   * mediaFileUrl/mediaThumbUrl pair keyed by `worldId` when omitted, so
   * existing private call sites are unaffected — and to no portrait image
   * at all if `worldId` is also absent (see resolvePortraitUrl). */
  buildMediaUrl?: (mediaId: string, thumbReady: boolean) => string
}

export type GraphCanvasHandle = {
  glideTo(nodeId: string): void
  zoomIn(): void
  zoomOut(): void
  fit(): void
}

/** Camera constants for the imperative handle. */
const ZOOM_STEP = 1.4
const GLIDE_SCALE = 1.5 // >= 1.2 required by the behavior contract; comfortably in portrait mode
const FIT_PADDING = 60
const SCALE_MIN = 0.25
const SCALE_MAX = 4
const FIT_SCALE_MAX = 1 // fit never zooms in past 100%, even for a tiny graph
const GLIDE_DURATION_MS = 600

const MOVE_THRESHOLD = 3
const SUMMARY_MAX = 60

// Label collision layout is O(n²) and depends on live positions, so it can't
// piggyback on the (now tick-stable) model memos below — but it also must not
// rerun 60×/sec. Recompute it at most this often as positions drift; a label
// trailing its node by a few frames during layout settle or a drag is
// imperceptible, whereas the per-frame O(n²) pass is the jank we're removing.
const LABEL_LAYOUT_THROTTLE_MS = 90
const ARROW_LEN = 8
const ARROW_WIDTH = 4

// Enter-animation window: an id stays "entering" long enough for its (possibly
// staggered) CSS animation to actually finish playing, not just for one commit.
export const ENTER_NODE_MS = 420 // matches the graph-materialize animation duration
export const ENTER_EDGE_MS = 2700 // matches graph-weave 0.9s x 3
export const ENTER_BUFFER_MS = 120 // slack so a slow paint doesn't clip the tail
export const ENTER_STAGGER_MS = 60 // per-item stagger within a single new-ids batch
export const ENTER_STAGGER_MAX_MS = 600 // stagger cap

export type EnterEntry = { at: number; delay: number }

/** Pure window predicate: is `entry` still within its enter animation, including
 * its stagger delay and a paint-slack buffer, as of `now`? Exported for unit tests. */
export function isEntering(entry: EnterEntry, durationMs: number, now: number): boolean {
  return now - entry.at < entry.delay + durationMs + ENTER_BUFFER_MS
}

/** First glyph of a name, upper-cased — the fallback "portrait" for nodes with none. */
function nodeInitial(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?'
}

/** One-line clamp: first ~60 chars + ellipsis when longer. */
function truncateSummary(text: string, max = SUMMARY_MAX): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** Rough average glyph width (px) at the node label's 10px font-size — good
 * enough for a collision estimate without measuring real text metrics. */
const LABEL_AVG_GLYPH_PX = 6

function estimateLabelWidth(name: string): number {
  return name.length * LABEL_AVG_GLYPH_PX
}

/** Arrowhead placement for a directional edge: tip offset back from the
 * target's center by its radius, rotated to the source→target angle. */
function arrowTransform(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  targetRadius: number,
): { x: number; y: number; deg: number } {
  const angle = Math.atan2(ty - sy, tx - sx)
  return {
    x: tx - Math.cos(angle) * targetRadius,
    y: ty - Math.sin(angle) * targetRadius,
    deg: (angle * 180) / Math.PI,
  }
}

// Do NOT wrap this component in React.memo. Since the useSimulation perf pass,
// `nodes`/`edges` are identity-stable across ticks (d3 mutates x/y in place), so
// the per-frame re-render that animates the canvas is driven entirely by the
// parent's per-tick `setTick`, not by prop identity. A memo would drop those
// re-renders and freeze the canvas. If memoization is ever needed, thread an
// explicit per-tick prop so the memo compare changes each frame.
export const GraphCanvas = forwardRef<GraphCanvasHandle, GraphCanvasProps>(function GraphCanvas(
  { worldId, nodes, edges, drag, selectedId, onSelect, onExpand, buildMediaUrl },
  ref,
) {
  const svgRef = useRef<SVGSVGElement>(null)
  const transformRef = useRef<ZoomTransform>(zoomIdentity) // driven by the d3-zoom 'zoom' event below
  const behaviorRef = useRef<ReturnType<typeof zoom<SVGSVGElement, unknown>> | null>(null)
  const [transform, setTransform] = useState<ZoomTransform>(zoomIdentity)
  const [mode, setMode] = useState<'near' | 'far'>('near')
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  // Time-windowed entry registry, keyed by node/edge id. Populated synchronously
  // during render (not in an effect) so a freshly-appeared id gets its enter
  // class on the very same render, and so a tick re-render — a new nodes/edges
  // array wrapper ~16ms later, same ids — doesn't reset the clock: the `has`
  // check below makes registration idempotent per id, which is also what makes
  // it safe under StrictMode's double-invoke (mirrors the gating note in
  // useSimulation's synchronous position init).
  const enteredRef = useRef(new Map<string, EnterEntry>())
  const dragState = useRef({ active: false, moved: false, startX: 0, startY: 0 })

  // `nodes`/`edges` from useSimulation are now stable across simulation ticks
  // (their array identity changes only when the model changes, not when d3
  // mutates positions), so every memo keyed on them below recomputes once per
  // model change instead of once per frame. Only `labelPlacements` genuinely
  // depends on positions, and it's throttled separately (see below).
  const maxDegree = useMemo(() => Math.max(1, ...nodes.map((n) => n.degree)), [nodes])
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  // Far-mode label allowlist: highest-degree nodes, by id — root/selection/hover
  // are added at render time regardless of degree rank.
  const topDegreeIds = useMemo(
    () => new Set([...nodes].sort((a, b) => b.degree - a.degree).slice(0, LABELED_DOT_COUNT).map((n) => n.id)),
    [nodes],
  )
  // Which nodes are candidates for a label at all, before collision layout —
  // same tier gate as before (everyone in portrait mode; root/selection/hover/
  // top-degree in dot mode).
  const tierEligible = useCallback(
    (n: SimNode) => mode !== 'far' || n.isRoot || n.id === selectedId || n.id === hoveredId || topDegreeIds.has(n.id),
    [mode, selectedId, hoveredId, topDegreeIds],
  )
  // Root/selection/hover always render their label (an important affordance
  // shouldn't vanish because a neighbor won the greedy pass) — passed to
  // computeVisibleLabels as reservations so their box is staked out BEFORE
  // the greedy pass runs, not just exempted from it at render time. Without
  // this, a lower-priority neighbor could still get accepted into the exact
  // space a forced label renders in, producing overlapping text right where
  // it's most visible.
  const forcedLabelIds = useMemo(() => {
    const ids = new Set<string>()
    if (selectedId) ids.add(selectedId)
    if (hoveredId) ids.add(hoveredId)
    for (const n of nodes) if (n.isRoot) ids.add(n.id)
    return ids
  }, [nodes, selectedId, hoveredId])
  // Collision-aware refinement within the tier-eligible candidate pool:
  // greedily places each label below its node, falling back to above when
  // below collides with a higher-priority neighbor (forced reservations
  // first, then highest-degree first), and hides it only when both
  // placements collide — so dense clusters thin out gracefully instead of
  // turning into unreadable noise. Maps a visible node id to which side of
  // the node its label renders on; an id absent from the map has no label.
  // Unlike the memos above, this genuinely depends on live node POSITIONS,
  // which change every tick — but the O(n²) collision pass is far too
  // expensive to rerun per frame. So it's throttled rather than memoized:
  // recomputed immediately whenever a MODEL-derived input changes (the node
  // set, zoom level k, or the forced/eligible tiers), and otherwise at most
  // once per LABEL_LAYOUT_THROTTLE_MS as positions drift. Kept in a ref (not
  // useMemo) because "enough wall-clock has elapsed" isn't a dependency React
  // can key on; the recompute reads live coordinates off the mutated node
  // objects. This mirrors the render-time ref-mutation pattern already used
  // for `enteredRef` below (and `nodesRef` in useSimulation) — idempotent per
  // input, so StrictMode's double-invoke collapses to one recompute.
  const labelStateRef = useRef<{
    at: number
    nodes: SimNode[] | null
    k: number
    forced: Set<string>
    tierKey: string
    placements: Map<string, LabelPlacement>
  }>({ at: -Infinity, nodes: null, k: 0, forced: new Set(), tierKey: '', placements: new Map() })
  const tierKey = `${mode}|${selectedId ?? ''}|${hoveredId ?? ''}`
  const ls = labelStateRef.current
  const labelInputsChanged =
    ls.nodes !== nodes || ls.k !== transform.k || ls.forced !== forcedLabelIds || ls.tierKey !== tierKey
  const nowForLabels = performance.now()
  if (labelInputsChanged || nowForLabels - ls.at >= LABEL_LAYOUT_THROTTLE_MS) {
    const candidates = nodes
      .filter(tierEligible)
      .map((n) => ({ id: n.id, x: n.x, y: n.y, degree: n.degree, labelWidth: estimateLabelWidth(n.name) }))
    ls.placements = computeVisibleLabels(candidates, transform.k, forcedLabelIds)
    ls.at = nowForLabels
    ls.nodes = nodes
    ls.k = transform.k
    ls.forced = forcedLabelIds
    ls.tierKey = tierKey
  }
  const labelPlacements = ls.placements

  // Deterministic paint order, sorted by name. Memoized on the tick-stable
  // `nodes` array so the localeCompare sort runs once per model change instead
  // of on every simulation tick (it previously re-sorted inline in the render
  // body — see the render map below, which now reuses this).
  const nodesByName = useMemo(() => [...nodes].sort((a, b) => a.name.localeCompare(b.name)), [nodes])

  const neighborsOfHovered = useMemo(() => {
    if (!hoveredId) return null
    const set = new Set([hoveredId])
    for (const e of edges) {
      if (e.source === hoveredId) set.add(e.target)
      if (e.target === hoveredId) set.add(e.source)
    }
    return set
  }, [hoveredId, edges])

  // jsdom's getBoundingClientRect/clientWidth/clientHeight are all zero, so
  // camera math falls back to a plausible viewport size in tests.
  function viewportSize(): [number, number] {
    const svg = svgRef.current
    return [svg?.clientWidth || 800, svg?.clientHeight || 600]
  }

  function viewportCenter(): [number, number] {
    const [w, h] = viewportSize()
    return [w / 2, h / 2]
  }

  // Scale `t` by `factor` around the screen point `center`, keeping the world
  // point currently under `center` fixed — the same invariant d3-zoom's own
  // scaleBy/scaleTo maintain.
  function scaleAround(t: ZoomTransform, factor: number, center: [number, number]): ZoomTransform {
    const k = Math.min(SCALE_MAX, Math.max(SCALE_MIN, t.k * factor))
    const [wx, wy] = t.invert(center)
    return zoomIdentity.translate(center[0], center[1]).scale(k).translate(-wx, -wy)
  }

  function fitTransform(): ZoomTransform {
    // Mirror the one-time initial pan (see the mount effect below): with no
    // nodes to bound, center the origin in the viewport instead of pinning it
    // to the top-left corner via a bare identity transform.
    if (nodes.length === 0) return zoomIdentity.translate(...viewportCenter())
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const n of nodes) {
      minX = Math.min(minX, n.x)
      maxX = Math.max(maxX, n.x)
      minY = Math.min(minY, n.y)
      maxY = Math.max(maxY, n.y)
    }
    const [w, h] = viewportSize()
    const boundsW = Math.max(maxX - minX, 1)
    const boundsH = Math.max(maxY - minY, 1)
    const rawK = Math.min((w - FIT_PADDING * 2) / boundsW, (h - FIT_PADDING * 2) / boundsH)
    const k = Math.min(FIT_SCALE_MAX, Math.max(SCALE_MIN, rawK))
    return zoomIdentity
      .translate(w / 2, h / 2)
      .scale(k)
      .translate(-(minX + maxX) / 2, -(minY + maxY) / 2)
  }

  // Applies a target transform through the installed zoom behavior so its
  // internal `__zoom` datum — the base the next wheel/drag gesture continues
  // from — stays in sync. Animated glide when motion is safe; otherwise an
  // instant jump applied synchronously through the plain selection (a
  // transitioned zoom.transform call always defers its first tick to a
  // timer/rAF, even at duration 0 — see d3-zoom's schedule()), which both
  // respects prefers-reduced-motion and keeps this synchronous for tests.
  function applyTransform(target: ZoomTransform) {
    const svgEl = svgRef.current
    const behavior = behaviorRef.current
    if (!svgEl || !behavior) return
    const selection = select(svgEl)
    if (motionSafe()) {
      selection.transition().duration(GLIDE_DURATION_MS).call(behavior.transform, target)
    } else {
      selection.call(behavior.transform, target)
    }
  }

  useEffect(() => {
    const svg = select(svgRef.current!)
    const behavior = zoom<SVGSVGElement, unknown>()
      .scaleExtent([SCALE_MIN, SCALE_MAX])
      // d3-zoom's default extent reads the SVG's width/height/viewBox SVGAnimatedLength
      // properties, which jsdom doesn't implement (throws on `.baseVal`). Supply our
      // own, using the same clientWidth/clientHeight fallback as the rest of the camera math.
      .extent((): [[number, number], [number, number]] => {
        const [w, h] = viewportSize()
        return [
          [0, 0],
          [w, h],
        ]
      })
      // Nodes own their mouse and touch events (drag-to-move, click-to-select),
      // but the wheel zooms over them as well.
      .filter((event: Event) => {
        if (event.type === 'wheel') return true
        if (opensMenu(event as MouseEvent)) return false
        return !(event.target as Element).closest('.graph-node')
      })
      .on('zoom', (e: { transform: ZoomTransform }) => {
        transformRef.current = e.transform
        setTransform(e.transform)
        setMode((prev) => (e.transform.k >= ZOOM_NEAR ? 'near' : e.transform.k <= ZOOM_FAR ? 'far' : prev))
      })
    svg.call(behavior)
    behaviorRef.current = behavior
    // useSimulation's x/y forces keep every node centered on world-origin (0,0)
    // regardless of viewport size, so an identity transform pins the whole
    // constellation to the SVG's top-left corner on first load — most nodes
    // render off-screen until the user manually zooms/fits/finds. Pan once,
    // synchronously (no transition), so the origin starts at the viewport's
    // center instead; the 'zoom' handler above syncs transform/mode state from
    // this call the same way it does for every later gesture. Subsequent
    // camera moves (glide/fit/zoom) go through `applyTransform` and are
    // unaffected by this one-time initial pan.
    svg.call(behavior.transform, zoomIdentity.translate(...viewportCenter()))
    return () => void svg.on('.zoom', null)
  }, [])

  useImperativeHandle(ref, () => ({
    zoomIn() {
      applyTransform(scaleAround(transformRef.current, ZOOM_STEP, viewportCenter()))
    },
    zoomOut() {
      applyTransform(scaleAround(transformRef.current, 1 / ZOOM_STEP, viewportCenter()))
    },
    glideTo(nodeId: string) {
      const node = nodeById.get(nodeId)
      if (!node) return
      const [w, h] = viewportSize()
      const k = Math.min(SCALE_MAX, Math.max(transformRef.current.k, GLIDE_SCALE))
      applyTransform(zoomIdentity.translate(w / 2, h / 2).scale(k).translate(-node.x, -node.y))
    },
    fit() {
      applyTransform(fitTransform())
    },
  }))

  const now = performance.now()
  let nodeBatch = 0
  for (const n of nodes) {
    if (!enteredRef.current.has(n.id)) {
      enteredRef.current.set(n.id, { at: now, delay: Math.min(nodeBatch * ENTER_STAGGER_MS, ENTER_STAGGER_MAX_MS) })
      nodeBatch++
    }
  }
  let edgeBatch = 0
  for (const e of edges) {
    if (!enteredRef.current.has(e.id)) {
      enteredRef.current.set(e.id, { at: now, delay: Math.min(edgeBatch * ENTER_STAGGER_MS, ENTER_STAGGER_MAX_MS) })
      edgeBatch++
    }
  }
  // Evict ids that are no longer part of the model (e.g. a filter toggled an
  // entity type off) — otherwise they keep their original `at` forever, so
  // toggling the type back on re-enters them with a stale timestamp: they'd
  // appear instantly while genuinely new nodes animate, AND the map would
  // grow unboundedly across toggles for the page's whole lifetime. Pruning
  // here, in the same pass that registers, means an id that returns later is
  // indistinguishable from a brand-new one — it re-enters with a fresh clock.
  const currentIds = new Set<string>()
  for (const n of nodes) currentIds.add(n.id)
  for (const e of edges) currentIds.add(e.id)
  for (const id of enteredRef.current.keys()) {
    if (!currentIds.has(id)) enteredRef.current.delete(id)
  }

  function handlePointerDown(id: string, e: React.PointerEvent<SVGGElement>) {
    // After a drag, a finger sends no click that would clear `moved`.
    dragState.current = { active: false, moved: false, startX: 0, startY: 0 }
    if (e.button !== 0 || opensMenu(e)) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dragState.current = { active: true, moved: false, startX: e.clientX, startY: e.clientY }
    drag.start(id)
  }

  function handlePointerMove(id: string, e: React.PointerEvent<SVGGElement>) {
    const state = dragState.current
    if (!state.active) return
    const dx = e.clientX - state.startX
    const dy = e.clientY - state.startY
    if (Math.hypot(dx, dy) > MOVE_THRESHOLD) state.moved = true
    const rect = svgRef.current?.getBoundingClientRect()
    const { x: tx, y: ty, k } = transformRef.current
    const simX = (e.clientX - (rect?.left ?? 0) - tx) / k
    const simY = (e.clientY - (rect?.top ?? 0) - ty) / k
    drag.move(id, simX, simY)
  }

  function handlePointerUp(id: string) {
    dragState.current.active = false
    drag.end(id)
  }

  function handleNodeClick(id: string) {
    const state = dragState.current
    if (state.moved) {
      state.moved = false
      return
    }
    onSelect(id)
  }

  function handleNodeKeyDown(id: string, e: React.KeyboardEvent<SVGGElement>) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect(id)
    }
  }

  function handleNodeDoubleClick(node: SimNode) {
    if (node.hasMore) onExpand(node.id)
  }

  function handleBackgroundClick(e: React.MouseEvent<SVGSVGElement>) {
    if (e.target === e.currentTarget) onSelect(null)
  }

  return (
    <svg
      ref={svgRef}
      className="h-full w-full bg-ground"
      data-zoom-mode={mode}
      onClick={handleBackgroundClick}
    >
      <g transform={`translate(${transform.x} ${transform.y}) scale(${transform.k})`}>
        {edges.map((e) => {
          const target = nodeById.get(e.target)
          const targetRadius = target ? nodeRadius(target.degree, maxDegree) : 0
          const incident = hoveredId !== null && (e.source === hoveredId || e.target === hoveredId)
          const dimmed = hoveredId !== null && !incident
          const entry = enteredRef.current.get(e.id) ?? { at: now, delay: 0 }
          const isNew = isEntering(entry, ENTER_EDGE_MS, now)
          const midX = (e.sx + e.tx) / 2
          const midY = (e.sy + e.ty) / 2
          const arrow = arrowTransform(e.sx, e.sy, e.tx, e.ty, targetRadius)
          const dimClass = dimmed ? 'graph-dim' : ''
          return (
            <g key={e.id}>
              <path
                className={[
                  'graph-edge',
                  isNew ? 'graph-edge-weave' : '',
                  dimClass,
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={isNew ? { animationDelay: `${entry.delay}ms` } : undefined}
                d={`M${e.sx} ${e.sy} L${e.tx} ${e.ty}`}
                stroke={e.color}
                strokeWidth={incident ? 2.5 : 1.5}
                strokeDasharray="6 4"
                fill="none"
                opacity={incident ? 1 : 0.7}
              />
              {e.directional && (
                <polygon
                  className={['graph-edge', dimClass].filter(Boolean).join(' ')}
                  points={`0,0 -${ARROW_LEN},-${ARROW_WIDTH} -${ARROW_LEN},${ARROW_WIDTH}`}
                  transform={`translate(${arrow.x} ${arrow.y}) rotate(${arrow.deg})`}
                  fill={e.color}
                />
              )}
              <text
                className={['graph-edge', dimClass].filter(Boolean).join(' ')}
                x={midX}
                y={midY}
                style={edgeLabelStyle}
                fontSize={8}
                textAnchor="middle"
              >
                {e.label}
              </text>
            </g>
          )
        })}
        {nodesByName.map((n) => {
          const radius = nodeRadius(n.degree, maxDegree)
          const selected = n.id === selectedId
          const dimmed = hoveredId !== null && !neighborsOfHovered?.has(n.id)
          const entry = enteredRef.current.get(n.id) ?? { at: now, delay: 0 }
          const isNew = isEntering(entry, ENTER_NODE_MS, now)
          const portraitUrl = n.portraitMediaId
            ? resolvePortraitUrl(worldId, buildMediaUrl, n.portraitMediaId, n.portraitThumbReady)
            : null
          // Far mode ("dot mode"): plain filled circles, and labels reserved
          // for the root, the current selection/hover, and the highest-degree
          // nodes — otherwise every name would overlap into noise when zoomed out.
          // `labelPlacements` already guarantees every `forcedLabelIds` member is
          // visible (computeVisibleLabels reserves their box before the greedy
          // pass), so no separate force-override is needed here.
          const labelPlacement = labelPlacements.get(n.id)
          const labelHidden = labelPlacement === undefined
          return (
            <g
              key={n.id}
              className={[
                'graph-node',
                isNew ? 'graph-node-enter' : '',
                dimmed ? 'graph-dim' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={isNew ? { animationDelay: `${entry.delay}ms` } : undefined}
              role="button"
              tabIndex={0}
              aria-label={n.name}
              data-node-id={n.id}
              transform={`translate(${n.x} ${n.y})`}
              onPointerDown={(e) => handlePointerDown(n.id, e)}
              onPointerMove={(e) => handlePointerMove(n.id, e)}
              onPointerUp={() => handlePointerUp(n.id)}
              onClick={() => handleNodeClick(n.id)}
              onDoubleClick={() => handleNodeDoubleClick(n)}
              onKeyDown={(e) => handleNodeKeyDown(n.id, e)}
              onMouseEnter={() => setHoveredId(n.id)}
              onMouseLeave={() => setHoveredId(null)}
            >
              {mode === 'far' ? (
                <circle r={radius} fill={n.color} />
              ) : (
                <>
                  <circle r={radius} fill="var(--color-surface)" stroke={n.color} strokeWidth={3} />
                  {portraitUrl ? (
                    <>
                      <clipPath id={`clip-${n.id}`}>
                        <circle r={radius} />
                      </clipPath>
                      <image
                        href={portraitUrl}
                        x={-radius}
                        y={-radius}
                        width={radius * 2}
                        height={radius * 2}
                        clipPath={`url(#clip-${n.id})`}
                        preserveAspectRatio="xMidYMid slice"
                      />
                    </>
                  ) : (
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontWeight="bold"
                      fill={n.color}
                      fontSize={radius}
                    >
                      {nodeInitial(n.name)}
                    </text>
                  )}
                </>
              )}
              {(n.isRoot || selected) && (
                <circle
                  r={radius}
                  fill="none"
                  stroke="var(--color-ink)"
                  strokeWidth={2}
                  strokeDasharray="4 3"
                />
              )}
              {n.hasMore && (
                <circle
                  r={radius + 4}
                  fill="none"
                  stroke={n.color}
                  strokeWidth={1.5}
                  strokeDasharray="3 3"
                />
              )}
              <circle className="graph-focus-ring" r={radius + 4} strokeWidth={2} />
              {selected && <circle className="graph-pulse" r={radius} fill="none" stroke="var(--color-primary)" strokeWidth={2} />}
              <text
                className={['graph-node-label', labelHidden ? 'label-hidden' : ''].filter(Boolean).join(' ')}
                y={labelPlacement === 'above' ? -(radius + 4) : radius + 12}
                textAnchor="middle"
                fill="var(--color-ink)"
                fontSize={10}
              >
                {n.name}
              </text>
              {selected && n.summary.trim() !== '' && (
                <text y={radius + 24} textAnchor="middle" fill="var(--color-ink-muted)" fontSize={9}>
                  {truncateSummary(n.summary)}
                </text>
              )}
            </g>
          )
        })}
      </g>
    </svg>
  )
})
