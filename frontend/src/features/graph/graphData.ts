import type { GraphEdge, GraphNode } from '../../api/generated/types.gen'
import { mediaFileUrl, mediaThumbUrl } from '../media/urls'

export type GraphLike = { truncated: boolean; nodes: GraphNode[]; edges: GraphEdge[] }

export type RenderNode = {
  id: string
  name: string
  slug: string
  entityTypeId: string
  color: string
  degree: number
  summary: string
  portraitMediaId: string | null
  portraitThumbReady: boolean
  hasMore: boolean
  isRoot: boolean
}
export type RenderEdge = {
  id: string
  source: string
  target: string
  label: string
  directional: boolean
  color: string
}
export type RenderModel = { nodes: RenderNode[]; edges: RenderEdge[] }

/** Shared guard for GraphCanvas/GraphInspector's media-url fallback:
 * `buildMediaUrl` (public composition) always wins when given. Otherwise
 * the private streamed-media route needs a real `worldId` — with neither,
 * there is no way to construct a valid media URL, so this returns `null`
 * (safe no-image render) rather than embed "undefined" in a `src`. */
export function resolvePortraitUrl(
  worldId: string | undefined,
  buildMediaUrl: ((mediaId: string, thumbReady: boolean) => string) | undefined,
  mediaId: string,
  thumbReady: boolean,
): string | null {
  if (buildMediaUrl) return buildMediaUrl(mediaId, thumbReady)
  if (!worldId) return null
  return thumbReady ? mediaThumbUrl(worldId, mediaId) : mediaFileUrl(worldId, mediaId)
}

/** Shared guard for GraphInspector's "Open entity" href fallback — same
 * shape as resolvePortraitUrl: `buildEntityHref` wins when given,
 * otherwise a real `worldId` is required to build the private route, else
 * `null` (safe no-link render) rather than `/worlds/undefined/entities/...`. */
export function resolveEntityHref(
  worldId: string | undefined,
  buildEntityHref: ((node: RenderNode) => string) | undefined,
  node: RenderNode,
): string | null {
  if (buildEntityHref) return buildEntityHref(node)
  if (!worldId) return null
  return `/worlds/${worldId}/entities/${node.id}`
}

export function mergeGraphs<T extends GraphLike>(base: T, extra: GraphLike): T {
  const nodes = new Map(base.nodes.map((n) => [n.id, n]))
  for (const n of extra.nodes) {
    const prev = nodes.get(n.id)
    // has_more is response-relative; on the merged canvas a node is fully
    // expanded once ANY response has shown its whole neighborhood.
    nodes.set(n.id, prev ? { ...prev, ...n, has_more: prev.has_more && n.has_more } : n)
  }
  const edges = new Map(base.edges.map((e) => [e.id, e]))
  for (const e of extra.edges) edges.set(e.id, e)
  return {
    ...base,
    truncated: base.truncated || extra.truncated,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  }
}

export type RenderOptions = {
  rootId: string | null
  hiddenEntityTypeIds: ReadonlySet<string>
  colorFor: (entityTypeId: string) => string
}

export function toRenderModel(graph: GraphLike, opts: RenderOptions): RenderModel {
  const visible = graph.nodes.filter((n) => !opts.hiddenEntityTypeIds.has(n.entity_type_id))
  const visibleIds = new Set(visible.map((n) => n.id))
  const typeByNode = new Map(graph.nodes.map((n) => [n.id, n.entity_type_id]))
  return {
    nodes: visible.map((n) => ({
      id: n.id,
      name: n.name,
      slug: n.slug,
      entityTypeId: n.entity_type_id,
      color: opts.colorFor(n.entity_type_id),
      degree: n.degree,
      summary: n.summary,
      portraitMediaId: n.portrait_media_id ?? null,
      portraitThumbReady: n.portrait_thumb_ready,
      hasMore: n.has_more,
      isRoot: n.id === opts.rootId,
    })),
    edges: graph.edges
      .filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target))
      .map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.label,
        directional: e.is_directional,
        color: opts.colorFor(typeByNode.get(e.source) ?? ''),
      })),
  }
}
