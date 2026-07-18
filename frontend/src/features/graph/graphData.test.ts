import { describe, expect, it } from 'vitest'
import type { GraphOut } from '../../api/generated/types.gen'
import { mergeGraphs, toElements } from './graphData'

const NODE = (id: string, typeId = 't-person', hasMore = false) => ({
  id, name: id.toUpperCase(), slug: id, entity_type_id: typeId, has_more: hasMore, summary: '', degree: 0, portrait_media_id: null, portrait_thumb_ready: false,
})
const EDGE = (id: string, source: string, target: string) => ({
  id, source, target, type_key: 'born-in', label: 'born in', is_directional: true,
})
const GRAPH = (nodes: ReturnType<typeof NODE>[], edges: ReturnType<typeof EDGE>[], truncated = false): GraphOut => ({
  root: 'a', truncated, nodes, edges,
})

describe('mergeGraphs', () => {
  it('dedupes nodes and edges by id', () => {
    const merged = mergeGraphs(
      GRAPH([NODE('a'), NODE('b')], [EDGE('e1', 'a', 'b')]),
      GRAPH([NODE('b'), NODE('c')], [EDGE('e1', 'a', 'b'), EDGE('e2', 'b', 'c')]),
    )
    expect(merged.nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c'])
    expect(merged.edges.map((e) => e.id).sort()).toEqual(['e1', 'e2'])
  })

  it('clears has_more once any response has fully expanded a node', () => {
    const merged = mergeGraphs(
      GRAPH([NODE('a'), NODE('b', 't-person', true)], []),
      GRAPH([NODE('b', 't-person', false)], []),
    )
    expect(merged.nodes.find((n) => n.id === 'b')!.has_more).toBe(false)
  })

  it('keeps truncation sticky', () => {
    const merged = mergeGraphs(GRAPH([NODE('a')], [], true), GRAPH([NODE('b')], []))
    expect(merged.truncated).toBe(true)
  })
})

describe('toElements', () => {
  it('hides filtered entity types and drops dangling edges', () => {
    const els = toElements(
      GRAPH(
        [NODE('a', 't-person'), NODE('b', 't-place')],
        [EDGE('e1', 'a', 'b')],
      ),
      { rootId: 'a', hiddenEntityTypeIds: new Set(['t-place']), colorFor: () => '#000' },
    )
    expect(els.map((e) => e.data.id)).toEqual(['a'])
  })

  it('flags the root and carries colors', () => {
    const els = toElements(GRAPH([NODE('a')], []), {
      rootId: 'a', hiddenEntityTypeIds: new Set(), colorFor: () => '#3e5ba9',
    })
    expect(els[0].data).toMatchObject({ id: 'a', isRoot: true, color: '#3e5ba9' })
  })

  it('colors edges by the SOURCE node entity type', () => {
    const els = toElements(
      GRAPH([NODE('a', 't-person'), NODE('b', 't-place')], [EDGE('e1', 'a', 'b')]),
      {
        rootId: 'a',
        hiddenEntityTypeIds: new Set(),
        colorFor: (typeId) => (typeId === 't-person' ? '#111111' : '#222222'),
      },
    )
    const edge = els.find((el) => 'source' in el.data) as { data: { color: string } }
    expect(edge.data.color).toBe('#111111')
  })
})
