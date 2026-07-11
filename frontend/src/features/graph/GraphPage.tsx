import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router'
import cytoscape from 'cytoscape'
import fcose from 'cytoscape-fcose'
import type { FcoseLayoutOptions } from 'cytoscape-fcose'
import {
  getGraphOptions,
  listEntityTypesOptions,
  listRelationshipTypesOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { getGraph } from '../../api/generated/sdk.gen'
import type { GraphOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { ErrorText } from '../../components/ui'
import { mergeGraphs, toElements } from './graphData'

cytoscape.use(fcose)

const FCOSE_LAYOUT: FcoseLayoutOptions = { name: 'fcose', animate: true }

const STYLE: cytoscape.CytoscapeOptions['style'] = [
  {
    selector: 'node',
    style: {
      label: 'data(name)',
      'background-color': 'data(color)',
      'font-size': '10px',
      'text-valign': 'bottom',
      'text-margin-y': 4,
    },
  },
  {
    selector: 'node[?hasMore]',
    style: { 'border-width': 2, 'border-style': 'dashed', 'border-color': '#78716c' },
  },
  {
    selector: 'node[?isRoot]',
    style: { 'border-width': 3, 'border-style': 'solid', 'border-color': '#1c1917' },
  },
  {
    selector: 'edge',
    style: {
      label: 'data(label)',
      'curve-style': 'bezier',
      width: 1.5,
      'line-color': '#d6d3d1',
      'font-size': '8px',
      'text-rotation': 'autorotate',
    },
  },
  {
    selector: 'edge[?directional]',
    style: { 'target-arrow-shape': 'triangle', 'target-arrow-color': '#d6d3d1' },
  },
]

export default function GraphPage() {
  const { worldId } = useParams()
  const [searchParams] = useSearchParams()
  const root = searchParams.get('root') ?? ''

  const [depth, setDepth] = useState(1)
  const [activeKeys, setActiveKeys] = useState<Set<string> | null>(null) // null = all
  const [hiddenEntityTypes, setHiddenEntityTypes] = useState<Set<string>>(new Set())
  const [graph, setGraph] = useState<GraphOut | null>(null)
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(null)
  const [expandError, setExpandError] = useState<unknown>(null)

  const entityTypes = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  const relTypes = useQuery(listRelationshipTypesOptions({ path: { world_id: worldId! } }))

  const typesParam = activeKeys ? [...activeKeys] : undefined
  // An explicitly empty selection means "show nothing", not "show everything" —
  // the generated client drops an empty types=[] from the query string, which the
  // server would otherwise interpret as unfiltered. So we don't run the query at all.
  const hasTypesSelected = activeKeys === null || activeKeys.size > 0
  const rootQuery = useQuery({
    ...getGraphOptions({
      path: { world_id: worldId! },
      query: { root, depth, types: typesParam },
    }),
    enabled: root !== '' && hasTypesSelected,
  })

  // A fresh root/depth/filter fetch resets the canvas; expansions merge in.
  useEffect(() => {
    if (rootQuery.data) {
      setGraph(rootQuery.data)
      setExpandError(null)
    }
  }, [rootQuery.data])

  const typesKey = typesParam?.join(',') ?? ''
  const expand = useCallback(
    async (nodeId: string) => {
      try {
        const res = await getGraph({
          path: { world_id: worldId! },
          query: {
            root: nodeId,
            depth: 1,
            types: typesKey ? typesKey.split(',') : undefined,
          },
          throwOnError: true,
        })
        setExpandError(null)
        setGraph((g) => (g ? mergeGraphs(g, res.data) : res.data))
      } catch (err) {
        setExpandError(err)
      }
    },
    [worldId, typesKey],
  )
  const expandRef = useRef(expand)
  expandRef.current = expand

  const colorFor = useMemo(() => {
    const byId = new Map((entityTypes.data ?? []).map((t) => [t.id, t.color]))
    return (typeId: string) => byId.get(typeId) ?? '#a8a29e'
  }, [entityTypes.data])

  const containerRef = useRef<HTMLDivElement>(null)
  const cyRef = useRef<cytoscape.Core | null>(null)

  useEffect(() => {
    if (!containerRef.current) return
    const cy = cytoscape({ container: containerRef.current, style: STYLE })
    cy.on('tap', 'node', (evt) => {
      const node = evt.target
      setSelected({ id: node.id(), name: node.data('name') })
      if (node.data('hasMore')) void expandRef.current(node.id())
    })
    cyRef.current = cy
    return () => {
      cy.destroy()
      cyRef.current = null
    }
  }, [])

  useEffect(() => {
    const cy = cyRef.current
    if (!cy) return
    cy.elements().remove()
    if (!graph || !hasTypesSelected) return
    cy.add(
      toElements(graph, {
        rootId: root,
        hiddenEntityTypeIds: hiddenEntityTypes,
        colorFor,
      }),
    )
    cy.layout(FCOSE_LAYOUT).run()
  }, [graph, hiddenEntityTypes, colorFor, root, hasTypesSelected])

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

  return (
    <div className="flex h-[calc(100vh-3.5rem)]">
      <aside className="w-64 shrink-0 space-y-4 overflow-y-auto border-r border-stone-200 p-4">
        <div>
          <label htmlFor="graph-depth" className="mb-1 block text-xs font-semibold text-stone-500 uppercase">
            Depth
          </label>
          <select
            id="graph-depth"
            className="w-full rounded border border-stone-300 px-2 py-1 text-sm"
            value={String(depth)}
            onChange={(e) => setDepth(Number(e.target.value))}
          >
            <option value="1">1</option>
            <option value="2">2</option>
            <option value="3">3</option>
          </select>
        </div>
        <fieldset>
          <legend className="mb-1 text-xs font-semibold text-stone-500 uppercase">
            Relationship types
          </legend>
          {(relTypes.data ?? []).map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm text-stone-700">
              <input
                type="checkbox"
                checked={activeKeys === null || activeKeys.has(t.key)}
                onChange={() => toggleRelType(t.key)}
              />
              {t.forward_label}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-xs font-semibold text-stone-500 uppercase">
            Entity types
          </legend>
          {(entityTypes.data ?? []).map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm text-stone-700">
              <input
                type="checkbox"
                checked={!hiddenEntityTypes.has(t.id)}
                onChange={() => toggleEntityType(t.id)}
              />
              {t.name}
            </label>
          ))}
        </fieldset>
        {selected && (
          <div className="rounded border border-stone-200 p-2">
            <p className="text-sm font-medium text-stone-800">{selected.name}</p>
            <Link
              to={`/worlds/${worldId}/entities/${selected.id}`}
              className="text-sm text-indigo-700 hover:underline"
            >
              Open entity
            </Link>
          </div>
        )}
        <p className="text-xs text-stone-400">
          Tap a dashed node to expand it. Tap any node to select it.
        </p>
      </aside>
      <main className="relative flex-1">
        {graph?.truncated && hasTypesSelected && (
          <p className="absolute top-2 left-2 z-10 rounded bg-amber-50 px-2 py-1 text-xs text-amber-700">
            Showing the first {graph.nodes.length} nodes — expand nodes to see more.
          </p>
        )}
        {rootQuery.isError && (
          <div className="p-4">
            <ErrorText>{errorDetail(rootQuery.error, 'Could not load graph')}</ErrorText>
          </div>
        )}
        {expandError !== null && (
          <div className="p-4">
            <ErrorText>{errorDetail(expandError, 'Could not expand that node')}</ErrorText>
          </div>
        )}
        {!root && (
          <p className="p-4 text-sm text-stone-400">
            Open the graph from an entity to choose a starting point.
          </p>
        )}
        {root && !hasTypesSelected && (
          <p className="p-4 text-sm text-stone-400">
            No relationship types selected — pick at least one to draw the graph.
          </p>
        )}
        <div ref={containerRef} className="h-full w-full" data-testid="graph-canvas" />
      </main>
    </div>
  )
}
