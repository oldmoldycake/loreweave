import type { GraphOut } from '../../api/generated/types.gen'

export function mergeGraphs(base: GraphOut, extra: GraphOut): GraphOut {
  const nodes = new Map(base.nodes.map((n) => [n.id, n]))
  for (const n of extra.nodes) {
    const prev = nodes.get(n.id)
    // has_more is response-relative; on the merged canvas a node is fully
    // expanded once ANY response has shown its whole neighborhood.
    nodes.set(n.id, prev ? { ...prev, has_more: prev.has_more && n.has_more } : n)
  }
  const edges = new Map(base.edges.map((e) => [e.id, e]))
  for (const e of extra.edges) edges.set(e.id, e)
  return {
    root: base.root,
    truncated: base.truncated || extra.truncated,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  }
}

export type ElementsOptions = {
  rootId: string
  hiddenEntityTypeIds: ReadonlySet<string>
  colorFor: (entityTypeId: string) => string
}

export function toElements(graph: GraphOut, opts: ElementsOptions) {
  const visible = new Set(
    graph.nodes
      .filter((n) => !opts.hiddenEntityTypeIds.has(n.entity_type_id))
      .map((n) => n.id),
  )
  const nodes = graph.nodes
    .filter((n) => visible.has(n.id))
    .map((n) => ({
      data: {
        id: n.id,
        name: n.name,
        color: opts.colorFor(n.entity_type_id),
        isRoot: n.id === opts.rootId,
        hasMore: n.has_more,
      },
    }))
  const typeByNode = new Map(graph.nodes.map((n) => [n.id, n.entity_type_id]))
  const edges = graph.edges
    .filter((e) => visible.has(e.source) && visible.has(e.target))
    .map((e) => ({
      data: {
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.label,
        directional: e.is_directional,
        color: opts.colorFor(typeByNode.get(e.source) ?? ''),
      },
    }))
  return [...nodes, ...edges]
}
