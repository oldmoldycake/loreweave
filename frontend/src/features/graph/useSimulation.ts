import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
} from 'd3-force'
import type { RenderEdge, RenderModel, RenderNode } from './graphData'
import { SIM, nodeRadius } from './graphStyles'

export type SimNode = RenderNode & {
  x: number
  y: number
  vx?: number
  vy?: number
  fx?: number | null
  fy?: number | null
}
export type PositionedEdge = RenderEdge & { sx: number; sy: number; tx: number; ty: number }

export function useSimulation(model: RenderModel, expandedAt: string | null) {
  const nodesRef = useRef(new Map<string, SimNode>())
  const simRef = useRef<Simulation<SimNode, undefined> | null>(null)
  const lastProcessedRef = useRef<{ model: RenderModel | null; expandedAt: string | null }>({
    model: null,
    expandedAt: null,
  })
  const [, setTick] = useState(0)

  // Synchronously initialize/update positions before render (d3 will refine via simulation).
  // Gated on referential identity of model/expandedAt so this only reruns when the inputs
  // actually change — not on every sim tick or drag-move re-render. This must stay idempotent:
  // it's also what makes StrictMode's double-invoke a no-op (second pass sees the same refs
  // as the first and skips, per Fix 2 below).
  if (lastProcessedRef.current.model !== model || lastProcessedRef.current.expandedAt !== expandedAt) {
    const prev = nodesRef.current
    const next = new Map<string, SimNode>()
    const origin = expandedAt ? prev.get(expandedAt) : undefined
    // d3-force's initializeNodes formula, applied eagerly so first-render positions for
    // no-origin spawns are finite AND pre-spread (a flat {x:0,y:0} stack relied on jiggle
    // from a later simulation tick that hasn't run yet on first render).
    const PHYLLO_RADIUS = 10
    const PHYLLO_ANGLE = Math.PI * (3 - Math.sqrt(5))
    let spawned = 0
    for (const n of model.nodes) {
      const existing = prev.get(n.id)
      if (existing) {
        // Warm restart: keep the object (d3 owns x/y/vx/vy on it), refresh data.
        next.set(n.id, Object.assign(existing, n))
      } else if (origin) {
        // Deterministic ring around the expansion origin — no Math.random.
        const angle = (spawned++ * 2.4) % (2 * Math.PI)
        next.set(n.id, { ...n, x: origin.x + 32 * Math.cos(angle), y: origin.y + 32 * Math.sin(angle) } as SimNode)
      } else {
        const i = next.size
        const r = PHYLLO_RADIUS * Math.sqrt(0.5 + i)
        const a = i * PHYLLO_ANGLE
        next.set(n.id, { ...n, x: r * Math.cos(a), y: r * Math.sin(a) } as SimNode)
      }
    }
    nodesRef.current = next
    lastProcessedRef.current = { model, expandedAt }
  }

  useLayoutEffect(() => {
    const nodes = [...nodesRef.current.values()]
    const links = model.edges.map((e) => ({ source: e.source, target: e.target }))
    const maxDegree = Math.max(1, ...model.nodes.map((n) => n.degree))

    let sim = simRef.current
    const firstRun = sim === null
    if (!sim) {
      sim = simRef.current = forceSimulation<SimNode>()
        .force('charge', forceManyBody<SimNode>().strength(SIM.charge))
        .force('x', forceX<SimNode>(0).strength(SIM.centerStrength))
        .force('y', forceY<SimNode>(0).strength(SIM.centerStrength))
        .on('tick', () => setTick((t) => t + 1))
    }
    sim.nodes(nodes)
    sim.force('link', forceLink<SimNode, { source: string; target: string }>(links).id((d) => d.id).distance(SIM.linkDistance))
    sim.force('collide', forceCollide<SimNode>((d) => nodeRadius(d.degree, maxDegree) + SIM.collidePad))
    sim.alpha(firstRun ? 1 : SIM.warmAlpha).restart()
  }, [model, expandedAt])

  useEffect(() => {
    return () => {
      simRef.current?.stop()
    }
  }, [])

  const byId = nodesRef.current
  // Positions live on the SimNode objects inside `byId`, and d3 mutates those
  // objects in place on every tick — the Map's own identity only changes when
  // the model/expandedAt changes (the block above reassigns nodesRef.current).
  // So memoize the node/edge ARRAYS on that Map identity: consumers get a
  // reference that is STABLE across ticks (their model-derived memos stop
  // recomputing 60×/sec) while still reading live coordinates off the mutated
  // node objects each render. Edge endpoint coordinates aren't carried on a
  // shared mutated object, so refresh them in place on every tick — O(edges),
  // and without allocating a new array or changing its identity.
  const viewRef = useRef<{ key: Map<string, SimNode> | null; nodes: SimNode[]; edges: PositionedEdge[] }>({
    key: null,
    nodes: [],
    edges: [],
  })
  if (viewRef.current.key !== byId) {
    viewRef.current = {
      key: byId,
      nodes: [...byId.values()],
      edges: model.edges.flatMap((e) => {
        const s = byId.get(e.source)
        const t = byId.get(e.target)
        return s && t ? [{ ...e, sx: s.x, sy: s.y, tx: t.x, ty: t.y }] : []
      }),
    }
  } else {
    for (const pe of viewRef.current.edges) {
      const s = byId.get(pe.source)
      const t = byId.get(pe.target)
      if (s && t) {
        pe.sx = s.x
        pe.sy = s.y
        pe.tx = t.x
        pe.ty = t.y
      }
    }
  }
  const nodes = viewRef.current.nodes
  const edges = viewRef.current.edges

  const drag = {
    start(id: string) {
      const n = byId.get(id)
      if (n) {
        n.fx = n.x
        n.fy = n.y
      }
      simRef.current?.alphaTarget(0.2).restart()
    },
    move(id: string, x: number, y: number) {
      const n = byId.get(id)
      if (n) {
        n.fx = x
        n.fy = y
      }
      setTick((t) => t + 1)
    },
    end(id: string) {
      const n = byId.get(id)
      if (n) {
        n.fx = null
        n.fy = null
      }
      simRef.current?.alphaTarget(0)
    },
  }

  return { nodes, edges, drag }
}
