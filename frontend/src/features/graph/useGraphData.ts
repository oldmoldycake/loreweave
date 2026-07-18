import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import {
  getGraphOptions,
  getGraphOverviewOptions,
  listEntityTypesOptions,
  listRelationshipTypesOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { getGraph } from '../../api/generated/sdk.gen'
import type { EntityTypeOut, RelationshipTypeOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { useToast } from '../../components/ui'
import { mergeGraphs, type GraphLike } from './graphData'

export type GraphMode = { kind: 'overview' } | { kind: 'root'; rootId: string }

export function useGraphData(worldId: string) {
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

  const entityTypes = useQuery(listEntityTypesOptions({ path: { world_id: worldId } }))
  const relTypes = useQuery(listRelationshipTypesOptions({ path: { world_id: worldId } }))

  const typesParam = activeKeys ? [...activeKeys] : undefined
  // Explicitly-empty selection means "show nothing" — don't query at all
  // (the generated client would drop an empty types=[] and the server would
  // read that as unfiltered).
  const hasTypesSelected = activeKeys === null || activeKeys.size > 0
  const rootQuery = useQuery({
    ...getGraphOptions({
      path: { world_id: worldId },
      query: { root, depth, types: typesParam },
    }),
    enabled: mode.kind === 'root' && hasTypesSelected,
  })
  const overviewQuery = useQuery({
    ...getGraphOverviewOptions({ path: { world_id: worldId } }),
    enabled: mode.kind === 'overview',
  })

  const fresh = mode.kind === 'root' ? rootQuery.data : overviewQuery.data
  useEffect(() => {
    if (fresh) {
      canvasGeneration.current += 1
      setGraph(fresh)
      setExpandedAt(null)
    }
  }, [fresh])

  const typesKey = typesParam?.join(',') ?? ''
  const expand = useCallback(
    async (nodeId: string) => {
      const generation = canvasGeneration.current
      try {
        const res = await getGraph({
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
    [worldId, typesKey, toast],
  )

  const toggleRelType = (key: string) => {
    setActiveKeys((prev) => {
      const all = new Set((relTypes.data ?? []).map((t) => t.key))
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

  const colorFor = useMemo(() => {
    const byId = new Map((entityTypes.data ?? []).map((t) => [t.id, t.color]))
    return (typeId: string) => byId.get(typeId) ?? 'var(--color-ink-faint)'
  }, [entityTypes.data])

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
    entityTypes: (entityTypes.data ?? []) as EntityTypeOut[],
    relTypes: (relTypes.data ?? []) as RelationshipTypeOut[],
    colorFor,
    expand,
    expandedAt,
  }
}
