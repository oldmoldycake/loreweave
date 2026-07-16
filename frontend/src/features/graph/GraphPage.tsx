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

// jsdom (tests) can't resolve CSS custom properties from stylesheets, so
// every read falls back to the light "linen" value of the same token.
const FALLBACK = {
  ink: '#23305a',
  inkFaint: '#8b8778',
} as const

function themeColor(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

const GRAPH_FONT = "'Bricolage Grotesque Variable', ui-sans-serif, sans-serif"

// Typed as StylesheetJsonBlock[] (not CytoscapeOptions['style'], which also
// allows a Promise) so the same return value works both for the
// cytoscape({ style }) constructor option and the cy.style(...) call below.
function buildGraphStyle(): cytoscape.StylesheetJsonBlock[] {
  const ink = themeColor('--color-ink', FALLBACK.ink)
  const faint = themeColor('--color-ink-faint', FALLBACK.inkFaint)
  return [
    {
      selector: 'node',
      style: {
        label: 'data(name)',
        'background-color': 'data(color)',
        color: ink,
        'font-family': GRAPH_FONT,
        'font-size': '10px',
        'text-valign': 'bottom',
        'text-margin-y': 4,
      },
    },
    {
      selector: 'node[?hasMore]',
      style: { 'border-width': 2, 'border-style': 'dashed', 'border-color': faint },
    },
    {
      selector: 'node[?isRoot]',
      style: { 'border-width': 3, 'border-style': 'solid', 'border-color': ink },
    },
    {
      selector: 'edge',
      style: {
        label: 'data(label)',
        'curve-style': 'bezier',
        width: 1.5,
        // Threads: dashed, tinted by the source entity's type color.
        'line-style': 'dashed',
        'line-dash-pattern': [6, 4],
        'line-color': 'data(color)',
        'line-opacity': 0.7,
        color: faint,
        'font-family': GRAPH_FONT,
        'font-size': '8px',
        'text-rotation': 'autorotate',
      },
    },
    {
      selector: 'edge[?directional]',
      style: { 'target-arrow-shape': 'triangle', 'target-arrow-color': 'data(color)' },
    },
  ]
}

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
  // Bumped whenever a fresh root fetch resets the canvas; expands started
  // against an older canvas are discarded instead of merging stale nodes.
  const canvasGeneration = useRef(0)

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
      canvasGeneration.current += 1
      setGraph(rootQuery.data)
      setExpandError(null)
    }
  }, [rootQuery.data])

  const typesKey = typesParam?.join(',') ?? ''
  const expand = useCallback(
    async (nodeId: string) => {
      const generation = canvasGeneration.current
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
        if (generation !== canvasGeneration.current) return // canvas was reset
        setExpandError(null)
        setGraph((g) => (g ? mergeGraphs(g, res.data) : res.data))
      } catch (err) {
        if (generation === canvasGeneration.current) setExpandError(err)
      }
    },
    [worldId, typesKey],
  )
  const expandRef = useRef(expand)
  expandRef.current = expand

  const colorFor = useMemo(() => {
    const byId = new Map((entityTypes.data ?? []).map((t) => [t.id, t.color]))
    return (typeId: string) => byId.get(typeId) ?? themeColor('--color-ink-faint', FALLBACK.inkFaint)
  }, [entityTypes.data])

  const containerRef = useRef<HTMLDivElement>(null)
  const cyRef = useRef<cytoscape.Core | null>(null)

  useEffect(() => {
    if (!containerRef.current) return
    const cy = cytoscape({ container: containerRef.current, style: buildGraphStyle() })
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
    // Re-tints on the next data render (expand/filter/depth change), not
    // instantly on a theme toggle with a static graph on screen — there's
    // no theme event bus this sprint, so the canvas just doesn't know a
    // toggle happened until something else already redraws it.
    cy.style(buildGraphStyle())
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
      <aside className="w-64 shrink-0 space-y-4 overflow-y-auto border-r border-hairline bg-ground p-4">
        <div>
          <label
            htmlFor="graph-depth"
            className="mb-1 block font-display text-xs font-semibold text-ink-muted uppercase"
          >
            Depth
          </label>
          <select
            id="graph-depth"
            className="w-full rounded border border-hairline bg-ground px-2 py-1 text-sm text-ink"
            value={String(depth)}
            onChange={(e) => setDepth(Number(e.target.value))}
          >
            <option value="1">1</option>
            <option value="2">2</option>
            <option value="3">3</option>
          </select>
        </div>
        <fieldset>
          <legend className="mb-1 font-display text-xs font-semibold text-ink-muted uppercase">
            Relationship types
          </legend>
          {(relTypes.data ?? []).map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm text-ink-muted">
              <input
                type="checkbox"
                className="accent-primary"
                checked={activeKeys === null || activeKeys.has(t.key)}
                onChange={() => toggleRelType(t.key)}
              />
              {t.forward_label}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend className="mb-1 font-display text-xs font-semibold text-ink-muted uppercase">
            Entity types
          </legend>
          {(entityTypes.data ?? []).map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm text-ink-muted">
              <input
                type="checkbox"
                className="accent-primary"
                checked={!hiddenEntityTypes.has(t.id)}
                onChange={() => toggleEntityType(t.id)}
              />
              {t.name}
            </label>
          ))}
        </fieldset>
        {selected && (
          <div className="rounded border border-hairline p-2">
            <p className="text-sm font-medium text-ink">{selected.name}</p>
            <Link
              to={`/worlds/${worldId}/entities/${selected.id}`}
              className="text-sm text-primary hover:underline"
            >
              Open entity
            </Link>
          </div>
        )}
        <p className="text-xs text-ink-faint">
          Tap a dashed node to expand it. Tap any node to select it.
        </p>
      </aside>
      <main className="relative flex-1">
        {graph?.truncated && hasTypesSelected && (
          <p className="absolute top-2 left-2 z-10 rounded bg-note-wash px-2 py-1 text-xs text-note-ink">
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
          <p className="p-4 text-sm text-ink-faint">
            Open the graph from an entity to choose a starting point.
          </p>
        )}
        {root && !hasTypesSelected && (
          <p className="p-4 text-sm text-ink-faint">
            No relationship types selected — pick at least one to draw the graph.
          </p>
        )}
        <div ref={containerRef} className="h-full w-full" data-testid="graph-canvas" />
      </main>
    </div>
  )
}
