import { describe, expect, it } from 'vitest'
import { mergeGraphs, resolveEntityHref, resolvePortraitUrl, toRenderModel } from './graphData'
import type { GraphNode, GraphEdge } from '../../api/generated/types.gen'
import type { RenderNode } from './graphData'

const NODE = (id: string, typeId = 't-person', extra: Partial<GraphNode> = {}): GraphNode => ({
  id, name: `n-${id}`, slug: `n-${id}`, entity_type_id: typeId, has_more: false,
  summary: '', degree: 0, portrait_media_id: null, portrait_thumb_ready: false,
  ...extra,
})
const EDGE = (id: string, source: string, target: string): GraphEdge => ({
  id, source, target, type_key: 'ally-of', label: 'ally of', is_directional: false,
})
const GRAPH = (nodes: GraphNode[], edges: GraphEdge[]) => ({
  truncated: false, nodes, edges,
})

describe('mergeGraphs', () => {
  it('unions nodes and edges by id', () => {
    const merged = mergeGraphs(
      { root: 'a', ...GRAPH([NODE('a'), NODE('b')], [EDGE('e1', 'a', 'b')]) },
      GRAPH([NODE('b'), NODE('c')], [EDGE('e2', 'b', 'c')]),
    )
    expect(merged.root).toBe('a') // base's extra fields survive
    expect(merged.nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c'])
    expect(merged.edges.map((e) => e.id).sort()).toEqual(['e1', 'e2'])
  })

  it('a node is fully expanded once ANY response says so', () => {
    const merged = mergeGraphs(
      GRAPH([NODE('a', 't-person', { has_more: true })], []),
      GRAPH([NODE('a', 't-person', { has_more: false })], []),
    )
    expect(merged.nodes[0].has_more).toBe(false)
  })

  it('truncation is sticky across merges', () => {
    const merged = mergeGraphs(
      { ...GRAPH([NODE('a')], []), truncated: true },
      GRAPH([NODE('b')], []),
    )
    expect(merged.truncated).toBe(true)
    const mergedOther = mergeGraphs(
      GRAPH([NODE('a')], []),
      { ...GRAPH([NODE('b')], []), truncated: true },
    )
    expect(mergedOther.truncated).toBe(true)
  })
})

describe('toRenderModel', () => {
  const colorFor = (typeId: string) => (typeId === 't-person' ? '#3e5ba9' : '#b4423a')

  it('maps nodes with color, root flag, and enrichment pass-through', () => {
    const model = toRenderModel(
      GRAPH([NODE('a', 't-person', { degree: 3, summary: 'S' }), NODE('b', 't-place')], []),
      { rootId: 'a', hiddenEntityTypeIds: new Set(), colorFor },
    )
    const a = model.nodes.find((n) => n.id === 'a')!
    expect(a).toMatchObject({ color: '#3e5ba9', isRoot: true, degree: 3, summary: 'S' })
    expect(model.nodes.find((n) => n.id === 'b')!.isRoot).toBe(false)
  })

  it('hides filtered entity types and their edges', () => {
    const model = toRenderModel(
      GRAPH([NODE('a'), NODE('b', 't-place')], [EDGE('e1', 'a', 'b')]),
      { rootId: null, hiddenEntityTypeIds: new Set(['t-place']), colorFor },
    )
    expect(model.nodes.map((n) => n.id)).toEqual(['a'])
    expect(model.edges).toEqual([])
  })

  it('edges carry the source type color and directionality', () => {
    const model = toRenderModel(
      GRAPH([NODE('a', 't-place'), NODE('b')], [EDGE('e1', 'a', 'b')]),
      { rootId: null, hiddenEntityTypeIds: new Set(), colorFor },
    )
    expect(model.edges[0]).toMatchObject({ color: '#b4423a', directional: false })
  })
})

describe('resolvePortraitUrl', () => {
  it('prefers buildMediaUrl when given, even with a worldId present', () => {
    const url = resolvePortraitUrl('w1', () => 'https://cdn.example/x', 'm1', true)
    expect(url).toBe('https://cdn.example/x')
  })

  it('falls back to the private streamed-media route when worldId is present', () => {
    expect(resolvePortraitUrl('w1', undefined, 'm1', true)).toBe('/api/worlds/w1/media/m1/thumb')
    expect(resolvePortraitUrl('w1', undefined, 'm1', false)).toBe('/api/worlds/w1/media/m1/file')
  })

  it('regression: no worldId and no buildMediaUrl returns null, never "undefined" in a URL', () => {
    expect(resolvePortraitUrl(undefined, undefined, 'm1', true)).toBeNull()
  })
})

describe('resolveEntityHref', () => {
  const NODE_REF: RenderNode = {
    id: 'a', name: 'Mira', slug: 'mira', entityTypeId: 't1', color: '#3e5ba9',
    degree: 1, summary: '', portraitMediaId: null, portraitThumbReady: false,
    hasMore: false, isRoot: false,
  }

  it('prefers buildEntityHref when given, even with a worldId present', () => {
    expect(resolveEntityHref('w1', (n) => `/p/aria/e/${n.slug}`, NODE_REF)).toBe('/p/aria/e/mira')
  })

  it('falls back to the private entity route when worldId is present', () => {
    expect(resolveEntityHref('w1', undefined, NODE_REF)).toBe('/worlds/w1/entities/a')
  })

  it('regression: no worldId and no buildEntityHref returns null, never "undefined" in a URL', () => {
    expect(resolveEntityHref(undefined, undefined, NODE_REF)).toBeNull()
  })
})
