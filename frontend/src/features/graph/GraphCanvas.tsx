import { useMemo, useRef, useState } from 'react'
import { mediaFileUrl, mediaThumbUrl } from '../media/urls'
import { nodeRadius } from './graphStyles' // LABELED_DOT_COUNT arrives with far mode in Task 8
import type { PositionedEdge, SimNode } from './useSimulation'

export type GraphCanvasProps = {
  worldId: string
  nodes: SimNode[]
  edges: PositionedEdge[]
  drag: { start(id: string): void; move(id: string, x: number, y: number): void; end(id: string): void }
  selectedId: string | null
  onSelect: (id: string | null) => void
  onExpand: (id: string) => void
}

const MOVE_THRESHOLD = 3
const SUMMARY_MAX = 60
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

export function GraphCanvas({ worldId, nodes, edges, drag, selectedId, onSelect, onExpand }: GraphCanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const transformRef = useRef({ x: 0, y: 0, k: 1 }) // Task 8 drives this from d3-zoom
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

  const maxDegree = Math.max(1, ...nodes.map((n) => n.degree))
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])

  const neighborsOfHovered = useMemo(() => {
    if (!hoveredId) return null
    const set = new Set([hoveredId])
    for (const e of edges) {
      if (e.source === hoveredId) set.add(e.target)
      if (e.target === hoveredId) set.add(e.source)
    }
    return set
  }, [hoveredId, edges])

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

  function handlePointerDown(id: string, e: React.PointerEvent<SVGGElement>) {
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
      onClick={handleBackgroundClick}
    >
      <g transform={`translate(${transformRef.current.x} ${transformRef.current.y}) scale(${transformRef.current.k})`}>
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
                fill="var(--color-ink-faint)"
                fontSize={8}
                textAnchor="middle"
              >
                {e.label}
              </text>
            </g>
          )
        })}
        {nodes.map((n) => {
          const radius = nodeRadius(n.degree, maxDegree)
          const selected = n.id === selectedId
          const dimmed = hoveredId !== null && !neighborsOfHovered?.has(n.id)
          const entry = enteredRef.current.get(n.id) ?? { at: now, delay: 0 }
          const isNew = isEntering(entry, ENTER_NODE_MS, now)
          const portraitUrl = n.portraitMediaId
            ? n.portraitThumbReady
              ? mediaThumbUrl(worldId, n.portraitMediaId)
              : mediaFileUrl(worldId, n.portraitMediaId)
            : null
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
              <circle r={radius} fill="var(--color-surface)" stroke={n.color} strokeWidth={3} />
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
              <circle className="graph-focus-ring" r={radius + 4} strokeWidth={2} />
              {selected && <circle className="graph-pulse" r={radius} fill="none" stroke="var(--color-primary)" strokeWidth={2} />}
              <text y={radius + 12} textAnchor="middle" fill="var(--color-ink)" fontSize={10}>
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
}
