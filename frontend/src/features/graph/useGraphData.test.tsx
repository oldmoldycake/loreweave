import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { ToastProvider } from '../../components/ui'
import { jsonResponse } from '../../test/helpers'
import { useGraphData } from './useGraphData'

const NODE = (id: string, hasMore = false) => ({
  id, name: `n-${id}`, slug: `n-${id}`, entity_type_id: 't1', has_more: hasMore,
  summary: '', degree: 1, portrait_media_id: null, portrait_thumb_ready: false,
})

function wrapper(route: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}

const stub = (routes: Record<string, unknown>) =>
  vi.stubGlobal('fetch', vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input)
    for (const [needle, body] of Object.entries(routes))
      if (url.includes(needle)) return Promise.resolve(jsonResponse(body))
    return Promise.resolve(jsonResponse([]))
  }))

afterEach(() => vi.unstubAllGlobals())

describe('useGraphData', () => {
  it('overview mode fetches the constellation when no root param', async () => {
    stub({ '/graph/overview': { truncated: false, nodes: [NODE('a')], edges: [] } })
    const { result } = renderHook(() => useGraphData('w1'), { wrapper: wrapper('/worlds/w1/graph') })
    expect(result.current.mode).toEqual({ kind: 'overview' })
    await waitFor(() => expect(result.current.graph?.nodes).toHaveLength(1))
  })

  it('root mode fetches the neighborhood for ?root=', async () => {
    stub({ '/graph/overview': { truncated: false, nodes: [], edges: [] },
           '/graph?': { root: 'a', truncated: false, nodes: [NODE('a')], edges: [] } })
    const { result } = renderHook(() => useGraphData('w1'), {
      wrapper: wrapper('/worlds/w1/graph?root=a'),
    })
    expect(result.current.mode).toEqual({ kind: 'root', rootId: 'a' })
    await waitFor(() => expect(result.current.graph?.nodes).toHaveLength(1))
  })

  it('expand merges new nodes and records the origin', async () => {
    stub({ '/graph/overview': { truncated: false, nodes: [NODE('a', true)], edges: [] },
           'root=a': { root: 'a', truncated: false,
             nodes: [NODE('a'), NODE('b')], edges: [] } })
    const { result } = renderHook(() => useGraphData('w1'), { wrapper: wrapper('/worlds/w1/graph') })
    await waitFor(() => expect(result.current.graph?.nodes).toHaveLength(1))
    await act(() => result.current.expand('a'))
    expect(result.current.graph?.nodes.map((n) => n.id).sort()).toEqual(['a', 'b'])
    expect(result.current.expandedAt).toBe('a')
  })

  it('expand failure surfaces an error toast', async () => {
    stub({ '/graph/overview': { truncated: false, nodes: [NODE('a', true)], edges: [] } })
    const { result } = renderHook(() => useGraphData('w1'), { wrapper: wrapper('/worlds/w1/graph') })
    await waitFor(() => expect(result.current.graph?.nodes).toHaveLength(1))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(null, 500)))
    await act(() => result.current.expand('a'))
    // Toast portal renders into document.body:
    expect(document.body.textContent).toContain('Could not expand that node')
  })

  it('mode identity is memoized across rerenders', async () => {
    stub({ '/graph/overview': { truncated: false, nodes: [], edges: [] } })
    const { result, rerender } = renderHook(() => useGraphData('w1'), {
      wrapper: wrapper('/worlds/w1/graph'),
    })
    const firstMode = result.current.mode
    rerender()
    const secondMode = result.current.mode
    expect(secondMode).toBe(firstMode)
  })
})
