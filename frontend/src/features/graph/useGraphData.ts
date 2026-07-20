import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import {
  getGraphOptions,
  getGraphOverviewOptions,
  listEntityTypesOptions,
  listRelationshipTypesOptions,
  publicGraphOptions,
  publicGraphOverviewOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { getGraph, publicGraph } from '../../api/generated/sdk.gen'
import type { EntityTypeOut, PublicTypeOut, RelationshipTypeOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { useToast } from '../../components/ui'
import { mergeGraphs, type GraphLike } from './graphData'

export type GraphMode = { kind: 'overview' } | { kind: 'root'; rootId: string }

/** Which backend surface to read the graph from. A bare worldId string is
 * sugar for `{ mode: 'private', worldId }` — every existing private call
 * site (`useGraphData(worldId!)`) keeps compiling and behaving unchanged.
 *
 * Public worlds have no standalone entity-type-list endpoint (only
 * PublicWorldOut.types, already fetched once by PublicLayout and available
 * via usePublicWorld()), so the public variant carries the caller's
 * already-resolved types rather than re-querying — this is a deliberate
 * deviation from the brief's bare `{mode:'public', worldSlug}` sketch, kept
 * minimal and noted in the task report. There's no public relationship-type
 * list at all, so relTypes is always `[]` in public mode. */
export type GraphSource =
  | { mode: 'private'; worldId: string }
  | { mode: 'public'; worldSlug: string; entityTypes: PublicTypeOut[] }

function resolveSource(source: string | GraphSource): GraphSource {
  return typeof source === 'string' ? { mode: 'private', worldId: source } : source
}

/** PublicTypeOut -> EntityTypeOut, fabricating the CRUD-only fields
 * (is_builtin/sort_order) that colorFor/typeName/GraphFilters never read —
 * same idiom as publicCalendar.ts's publicEngineDefFrom. */
function padEntityTypes(types: PublicTypeOut[]): EntityTypeOut[] {
  return types.map((t, i) => ({ ...t, is_builtin: false, sort_order: i }))
}

export function useGraphData(source: string | GraphSource) {
  const resolved = resolveSource(source)
  const isPublic = resolved.mode === 'public'
  const worldId = resolved.mode === 'private' ? resolved.worldId : ''
  const worldSlug = resolved.mode === 'public' ? resolved.worldSlug : ''

  const [searchParams] = useSearchParams()
  const root = searchParams.get('root') ?? ''
  // Memoized: mode's identity feeds GraphPage's render-model memo, which
  // gates useSimulation's warm restarts — a fresh literal per render would
  // reheat the simulation on every tick.
  const mode: GraphMode = useMemo(
    () => (root ? { kind: 'root', rootId: root } : { kind: 'overview' }),
    [root],
  )
  const toast = useToast()

  const [depth, setDepth] = useState(1)
  const [activeKeys, setActiveKeys] = useState<Set<string> | null>(null) // null = all
  const [hiddenEntityTypes, setHiddenEntityTypes] = useState<Set<string>>(new Set())
  const [graph, setGraph] = useState<GraphLike | null>(null)
  const [expandedAt, setExpandedAt] = useState<string | null>(null)
  // Bumped whenever a fresh fetch resets the canvas; expands started against
  // an older canvas are discarded instead of merging stale nodes.
  const canvasGeneration = useRef(0)

  const entityTypesQuery = useQuery({
    ...listEntityTypesOptions({ path: { world_id: worldId } }),
    enabled: !isPublic,
  })
  const relTypesQuery = useQuery({
    ...listRelationshipTypesOptions({ path: { world_id: worldId } }),
    enabled: !isPublic,
  })

  const typesParam = activeKeys ? [...activeKeys] : undefined
  // Explicitly-empty selection means "show nothing" — don't query at all
  // (the generated client would drop an empty types=[] and the server would
  // read that as unfiltered).
  const hasTypesSelected = activeKeys === null || activeKeys.size > 0

  const privateRootQuery = useQuery({
    ...getGraphOptions({ path: { world_id: worldId }, query: { root, depth, types: typesParam } }),
    enabled: !isPublic && mode.kind === 'root' && hasTypesSelected,
  })
  const publicRootQuery = useQuery({
    ...publicGraphOptions({ path: { world_slug: worldSlug }, query: { root, depth, types: typesParam } }),
    enabled: isPublic && mode.kind === 'root' && hasTypesSelected,
  })
  const privateOverviewQuery = useQuery({
    ...getGraphOverviewOptions({ path: { world_id: worldId } }),
    enabled: !isPublic && mode.kind === 'overview',
  })
  const publicOverviewQuery = useQuery({
    ...publicGraphOverviewOptions({ path: { world_slug: worldSlug } }),
    enabled: isPublic && mode.kind === 'overview',
  })

  const rootQuery = isPublic ? publicRootQuery : privateRootQuery
  const overviewQuery = isPublic ? publicOverviewQuery : privateOverviewQuery

  const typesKey = typesParam?.join(',') ?? ''
  // Identifies which query result should currently drive the canvas — must
  // capture every component of the *real* TanStack query key so a change on
  // any of them is treated as a cross-key transition. That real key is
  // built by the generated client's `createQueryKey` from `path` + `query`
  // (see getGraphOptions/getGraphOverviewOptions in
  // api/generated/@tanstack/react-query.gen.ts): `path.world_id`/
  // `path.world_slug` plus, in root mode, `query.root`/`depth`/`types`. The
  // world identifier is included here even though no current in-app path
  // changes it without unmounting GraphPage (no world switcher keeps it
  // mounted) — dropping it would silently reintroduce this exact bug the
  // moment one does (the maps route already had to solve the identical
  // router-doesn't-remount-on-param-change problem with `key={mapId}` on
  // KeyedMapViewerPage).
  // A background refetch of the SAME key must NOT clear `graph` (react-query
  // keeps serving the last-good `data` for that key while it revalidates —
  // that's what the `fresh` gating below already protects, and it's the
  // no-flicker property this hook has always relied on). But when the key
  // itself changes (world change, root swap, depth/filter change,
  // overview<->root), the previous key's graph is no longer the one the
  // URL/filters describe — clear it immediately so the skeleton (loading)
  // or error banner (failed) renders alone instead of layering over a
  // stale, still-interactive graph.
  const worldKey = isPublic ? worldSlug : worldId
  const activeKey =
    mode.kind === 'root' ? `${worldKey}|root|${root}|${depth}|${typesKey}` : `${worldKey}|overview`
  const lastKeyRef = useRef(activeKey)
  useEffect(() => {
    if (lastKeyRef.current !== activeKey) {
      lastKeyRef.current = activeKey
      // Also bump the canvas generation so an expand() still in flight
      // against the old key can't land its result into the now-cleared
      // graph once it resolves (see the `generation` guard in expand below).
      canvasGeneration.current += 1
      setGraph(null)
      setExpandedAt(null)
    }
  }, [activeKey])

  const fresh = mode.kind === 'root' ? rootQuery.data : overviewQuery.data
  useEffect(() => {
    if (fresh) {
      canvasGeneration.current += 1
      setGraph(fresh)
      setExpandedAt(null)
    }
  }, [fresh])
  const expand = useCallback(
    async (nodeId: string) => {
      const generation = canvasGeneration.current
      try {
        const res = isPublic
          ? await publicGraph({
              path: { world_slug: worldSlug },
              query: { root: nodeId, depth: 1, types: typesKey ? typesKey.split(',') : undefined },
              throwOnError: true,
            })
          : await getGraph({
              path: { world_id: worldId },
              query: { root: nodeId, depth: 1, types: typesKey ? typesKey.split(',') : undefined },
              throwOnError: true,
            })
        if (generation !== canvasGeneration.current) return // canvas was reset
        setGraph((g) => (g ? mergeGraphs(g, res.data) : res.data))
        setExpandedAt(nodeId)
      } catch (err) {
        if (generation === canvasGeneration.current)
          toast.error(errorDetail(err, 'Could not expand that node'))
      }
    },
    [isPublic, worldId, worldSlug, typesKey, toast],
  )

  const toggleRelType = (key: string) => {
    setActiveKeys((prev) => {
      const all = new Set((relTypesQuery.data ?? []).map((t) => t.key))
      const next = new Set(prev ?? all)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next.size === all.size ? null : next
    })
  }
  const toggleEntityType = (id: string) => {
    setHiddenEntityTypes((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // `resolved` (and the source object public callers pass) is a fresh
  // literal every render — depend on the underlying PublicTypeOut[]
  // reference (stable: it's PublicWorldOut.types from the query cache) so
  // the memo below doesn't recompute every render.
  const publicEntityTypesInput = resolved.mode === 'public' ? resolved.entityTypes : null
  const entityTypes: EntityTypeOut[] = useMemo(
    () => (isPublic ? padEntityTypes(publicEntityTypesInput ?? []) : (entityTypesQuery.data ?? [])),
    [isPublic, publicEntityTypesInput, entityTypesQuery.data],
  )
  // Public worlds have no relationship-type listing endpoint — the relevant
  // filter section degrades to its existing "No relationship types" empty
  // state (GraphFilters already handles an empty list gracefully).
  const relTypes: RelationshipTypeOut[] = isPublic ? [] : (relTypesQuery.data ?? [])

  const colorFor = useMemo(() => {
    const byId = new Map(entityTypes.map((t) => [t.id, t.color]))
    return (typeId: string) => byId.get(typeId) ?? 'var(--color-ink-faint)'
  }, [entityTypes])

  return {
    mode,
    graph,
    isPending: mode.kind === 'root' ? hasTypesSelected && rootQuery.isPending : overviewQuery.isPending,
    loadError: mode.kind === 'root' ? (rootQuery.isError ? rootQuery.error : null) : overviewQuery.isError ? overviewQuery.error : null,
    depth,
    setDepth,
    activeKeys,
    toggleRelType,
    hiddenEntityTypes,
    toggleEntityType,
    hasTypesSelected,
    entityTypes,
    relTypes,
    colorFor,
    expand,
    expandedAt,
  }
}
