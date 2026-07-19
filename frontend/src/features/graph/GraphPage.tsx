import { useMemo, useRef, useState, useEffect } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { ErrorText, SkeletonRows } from '../../components/ui'
import { errorDetail } from '../../api/errors'
import { IconTopologyStar3 } from '@tabler/icons-react'
import { toRenderModel, type RenderNode } from './graphData'
import { useGraphData, type GraphSource } from './useGraphData'
import { useSimulation } from './useSimulation'
import { GraphCanvas, type GraphCanvasHandle } from './GraphCanvas'
import { FindInGraph } from './FindInGraph'
import { GraphFilters } from './GraphFilters'
import { GraphInspector } from './GraphInspector'
import { ZoomControls } from './ZoomControls'

export type GraphPageProps = {
  /** Which world/back-end surface to read from; omit for the default
   * private worldId-from-route behavior (private call sites unaffected). */
  source?: GraphSource
  /** "Open entity" href override — see GraphInspector's identical prop. */
  buildEntityHref?: (node: RenderNode) => string
  /** Portrait URL override — see GraphCanvas's identical prop. */
  buildMediaUrl?: (mediaId: string, thumbReady: boolean) => string
  /** Where the empty-state "Entities" link points; defaults to the private
   * entity browser at `/worlds/{worldId}/entities`. */
  entitiesHref?: string
}

export default function GraphPage({ source, buildEntityHref, buildMediaUrl, entitiesHref }: GraphPageProps = {}) {
  const { worldId } = useParams()
  const [, setSearchParams] = useSearchParams()
  const data = useGraphData(source ?? worldId!)
  // GraphCanvas/GraphInspector own the worldId-vs-override fallback guard
  // themselves (resolvePortraitUrl/resolveEntityHref in graphData.ts) — pass
  // worldId/buildEntityHref/buildMediaUrl straight through rather than
  // duplicating that fallback logic here. Only the empty-state "Entities"
  // link is GraphPage's own concern, guarded the same way: no safe route
  // without a real worldId, so omit the link entirely rather than render
  // "/worlds/undefined/entities".
  const resolvedEntitiesHref = entitiesHref ?? (worldId ? `/worlds/${worldId}/entities` : null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const canvasRef = useRef<GraphCanvasHandle>(null)

  const model = useMemo(
    () =>
      data.graph && data.hasTypesSelected
        ? toRenderModel(data.graph, {
            rootId: data.mode.kind === 'root' ? data.mode.rootId : null,
            hiddenEntityTypeIds: data.hiddenEntityTypes,
            colorFor: data.colorFor,
          })
        : { nodes: [], edges: [] },
    [data.graph, data.hasTypesSelected, data.mode, data.hiddenEntityTypes, data.colorFor],
  )
  const sim = useSimulation(model, data.expandedAt)
  const selected = selectedId ? (model.nodes.find((n) => n.id === selectedId) ?? null) : null
  const typeName = useMemo(() => {
    const byId = new Map(data.entityTypes.map((t) => [t.id, t.name]))
    return (id: string) => byId.get(id) ?? 'Unknown'
  }, [data.entityTypes])
  const rootName =
    data.mode.kind === 'root'
      ? (model.nodes.find((n) => n.isRoot)?.name ?? '…')
      : null

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return
      if (e.key === 'Escape') setSelectedId(null)
      if (e.key === '+' || e.key === '=') canvasRef.current?.zoomIn()
      if (e.key === '-') canvasRef.current?.zoomOut()
      if (e.key === '0') canvasRef.current?.fit()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="relative h-full overflow-hidden">
      <GraphCanvas
        ref={canvasRef}
        worldId={worldId}
        nodes={sim.nodes}
        edges={sim.edges}
        drag={sim.drag}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onExpand={(id) => void data.expand(id)}
        buildMediaUrl={buildMediaUrl}
      />
      <FindInGraph
        nodes={model.nodes}
        onPick={(id) => {
          setSelectedId(id)
          canvasRef.current?.glideTo(id)
        }}
      />
      <GraphFilters
        mode={data.mode.kind}
        depth={data.depth}
        setDepth={data.setDepth}
        relTypes={data.relTypes}
        activeKeys={data.activeKeys}
        toggleRelType={data.toggleRelType}
        entityTypes={data.entityTypes}
        hiddenEntityTypes={data.hiddenEntityTypes}
        toggleEntityType={data.toggleEntityType}
      />
      <GraphInspector
        node={selected}
        worldId={worldId}
        typeName={typeName}
        onClose={() => setSelectedId(null)}
        onExpand={(id) => void data.expand(id)}
        onFocusHere={(id) => setSearchParams({ root: id })}
        buildEntityHref={buildEntityHref}
        buildMediaUrl={buildMediaUrl}
      />
      <ZoomControls
        onZoomIn={() => canvasRef.current?.zoomIn()}
        onZoomOut={() => canvasRef.current?.zoomOut()}
        onFit={() => canvasRef.current?.fit()}
        onHome={() =>
          data.mode.kind === 'root'
            ? canvasRef.current?.glideTo(data.mode.rootId)
            : canvasRef.current?.fit()
        }
        homeLabel={data.mode.kind === 'root' ? 'Back to root' : 'Overview'}
      />
      {data.mode.kind === 'root' && (
        <div className="pop-in absolute bottom-4 left-4 flex items-center gap-2 rounded-full border border-hairline bg-surface px-3 py-1 text-xs text-ink-muted shadow-md">
          <span>Web of {rootName}</span>
          <button
            type="button"
            className="rounded text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            onClick={() => setSearchParams({})}
          >
            ← Overview
          </button>
        </div>
      )}
      {data.graph?.truncated && data.hasTypesSelected && (
        <p className="absolute top-16 left-4 z-10 rounded bg-note-wash px-2 py-1 text-xs text-note-ink">
          Showing the first {data.graph.nodes.length} nodes — expand nodes to see more.
        </p>
      )}
      {data.loadError != null && (
        <div className="absolute inset-x-0 top-16 mx-auto max-w-md p-4">
          <ErrorText>{errorDetail(data.loadError, 'Could not load graph')}</ErrorText>
        </div>
      )}
      {!data.hasTypesSelected && (
        <p className="absolute inset-x-0 top-1/2 text-center text-sm text-ink-faint">
          No relationship types selected — pick at least one to draw the graph.
        </p>
      )}
      {data.isPending && (
        <div className="absolute inset-x-0 top-24 mx-auto max-w-sm">
          <SkeletonRows count={3} />
        </div>
      )}
      {!data.isPending && data.mode.kind === 'overview' && data.graph?.nodes.length === 0 && (
        <div className="absolute inset-x-0 top-1/3 mx-auto max-w-sm rounded border border-dashed border-hairline px-6 py-10 text-center">
          <IconTopologyStar3 size={28} aria-hidden className="mx-auto mb-2 text-ink-faint" />
          <p className="text-sm text-ink-muted">
            Nothing to weave yet — create entities and relationships to see the web.
          </p>
          {resolvedEntitiesHref && (
            <Link
              className="mt-2 inline-block text-sm text-primary hover:underline"
              to={resolvedEntitiesHref}
            >
              Entities
            </Link>
          )}
        </div>
      )}
    </div>
  )
}
