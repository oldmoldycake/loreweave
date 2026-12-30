import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getGraphOverviewQueryKey,
  getWorldQueryKey,
  listEntityTypesQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import { jsonResponse } from '../../test/helpers'
import { useClothWorld } from './useClothWorld'
import type { ClothWorld } from './weave'

afterEach(() => vi.unstubAllGlobals())

const nodes = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `e${i}`,
    name: `Entity ${i}`,
    entity_type_id: 't1',
  }))

/** A server with one world, which a test can add to and break. */
function serve(count = 2) {
  const server = {
    count,
    edges: [{ source: 'e0', target: 'e1' }],
    broken: '',
    asked: [] as string[],
  }
  vi.stubGlobal('fetch', async (request: Request) => {
    const { pathname, search } = new URL(request.url)
    server.asked.push(pathname + search)
    if (server.broken && pathname.endsWith(server.broken))
      return jsonResponse({ detail: 'broken' }, 500)
    if (pathname.endsWith('/graph/overview'))
      return jsonResponse({
        nodes: nodes(server.count),
        edges: server.edges,
        mentions: [],
        truncated: false,
      })
    if (pathname.endsWith('/entities/types'))
      return jsonResponse([{ id: 't1', key: 'place', name: 'Place', color: '#10b981' }])
    return jsonResponse({ id: 'w1', name: 'Vale', mood: 'sea', entity_count: server.count })
  })
  return server
}

function start(focus?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return { client, ...renderHook(() => useClothWorld('w1', focus), { wrapper }) }
}

const path = { world_id: 'w1' }

describe('useClothWorld', () => {
  it('puts the world together once everything is there', async () => {
    const server = serve()
    const { result, rerender } = start()
    expect(result.current.world).toBeUndefined()
    await waitFor(() => expect(result.current.world).toBeDefined())
    expect(result.current.world).toEqual({
      threads: [
        { id: 'e0', name: 'Entity 0', color: '#10b981' },
        { id: 'e1', name: 'Entity 1', color: '#10b981' },
      ],
      links: [[0, 1]],
      count: 2,
    })
    expect(server.asked).toContain('/api/worlds/w1/graph/overview?limit=100')
    // The cloth is painted again for every new object it's given.
    const { world } = result.current
    rerender()
    expect(result.current.world).toBe(world)
  })

  it('goes without threads if the overview fails', async () => {
    const server = serve(7)
    server.broken = '/graph/overview'
    const { result } = start()
    await waitFor(() =>
      expect(result.current.world).toEqual({ threads: [], links: [], count: 7 }),
    )
  })

  it('brings the new world after a save', async () => {
    const server = serve(2)
    const { result } = start()
    await waitFor(() => expect(result.current.world).toBeDefined())
    server.count = 3
    let fresh: ClothWorld | undefined
    await act(async () => {
      fresh = await result.current.refresh()
    })
    expect(fresh!.count).toBe(3)
    expect(fresh!.threads).toHaveLength(3)
    await waitFor(() => expect(result.current.world).toEqual(fresh))
  })

  it('puts the links of an entity first that has only just been made', async () => {
    // Far more links than a cloth can show.
    const server = serve(100)
    server.edges = Array.from({ length: 99 }, (_, i) => ({ source: `e${i}`, target: `e${i + 1}` }))
    const { result } = start()
    await waitFor(() => expect(result.current.world).toBeDefined())
    const linksAfter = async (focus?: string) => {
      let fresh: ClothWorld | undefined
      await act(async () => {
        fresh = await result.current.refresh(focus)
      })
      return fresh!.links
    }
    const shown = new Set((await linksAfter()).flat())
    const made = server.edges.findIndex((_, i) => !shown.has(i))
    expect((await linksAfter(`e${made}`))[0]).toContain(made)
  })

  it('keeps the last known world if that fails', async () => {
    const server = serve(2)
    const { result } = start()
    await waitFor(() => expect(result.current.world).toBeDefined())
    const { world } = result.current
    server.count = 3
    server.broken = '/graph/overview'
    let fresh: ClothWorld | undefined
    await act(async () => {
      fresh = await result.current.refresh()
    })
    expect(fresh).toBe(world)
  })

  it('has something to give even if nothing was ever loaded', async () => {
    const server = serve()
    server.broken = '/worlds/w1'
    const { result } = start()
    await waitFor(() => expect(server.asked).toHaveLength(3))
    let fresh: ClothWorld | undefined
    await act(async () => {
      fresh = await result.current.refresh()
    })
    expect(fresh).toEqual({ threads: [], links: [], count: 0 })
    expect(result.current.world).toBeUndefined()
  })

  it('hears of what the pages of the app invalidate', async () => {
    const server = serve()
    const { result, client } = start()
    await waitFor(() => expect(result.current.world).toBeDefined())
    // The keys those pages use, without the limit this hook asks for.
    for (const [queryKey, asks] of [
      [getGraphOverviewQueryKey({ path }), '/api/worlds/w1/graph/overview?limit=100'],
      [listEntityTypesQueryKey({ path }), '/api/worlds/w1/entities/types'],
      [getWorldQueryKey({ path }), '/api/worlds/w1'],
    ] as const) {
      server.asked = []
      await act(() => client.invalidateQueries({ queryKey }))
      expect(server.asked).toEqual([asks])
    }
  })
})
