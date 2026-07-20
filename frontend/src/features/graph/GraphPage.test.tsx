import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import GraphPage from './GraphPage'

const NODE = (id: string, hasMore = false) => ({
  id,
  name: `n-${id}`,
  slug: `n-${id}`,
  entity_type_id: 't1',
  has_more: hasMore,
  summary: '',
  degree: 1,
  portrait_media_id: null,
  portrait_thumb_ready: false,
})

const REL_TYPES = [
  {
    id: 'rt1',
    key: 'born-in',
    forward_label: 'born in',
    inverse_label: 'birthplace of',
    is_directional: true,
    is_symmetric: false,
    is_builtin: true,
    sort_order: 0,
  },
]

// `needle` order matters: '/graph?' must not accidentally match '/graph/overview'
// (it can't — the literal '?' isn't in that path — but callers list the more
// specific needles first anyway for clarity).
function stubRoutes(routes: Record<string, unknown>) {
  return vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input)
    for (const [needle, body] of Object.entries(routes)) {
      if (url.includes(needle)) return Promise.resolve(jsonResponse(body))
    }
    return Promise.resolve(jsonResponse([]))
  })
}

function renderOverview() {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/graph" element={<GraphPage />} />
    </Routes>,
    { route: '/worlds/w1/graph' },
  )
}

function renderRoot(root = 'a') {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/graph" element={<GraphPage />} />
    </Routes>,
    { route: `/worlds/w1/graph?root=${root}` },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('GraphPage', () => {
  it('overview mode renders node buttons from the constellation payload', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/graph/overview': { truncated: false, nodes: [NODE('a'), NODE('b')], edges: [] },
        '/entities/types': [],
        '/relationships/types': [],
      }),
    )
    renderOverview()
    expect(await screen.findByRole('button', { name: 'n-a' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'n-b' })).toBeInTheDocument()
  })

  it('?root= deep link fetches the neighborhood and shows the "Web of" breadcrumb', async () => {
    const fetchMock = stubRoutes({
      '/graph/overview': { truncated: false, nodes: [], edges: [] },
      '/graph?': { root: 'a', truncated: false, nodes: [NODE('a')], edges: [] },
      '/entities/types': [],
      '/relationships/types': [],
    })
    vi.stubGlobal('fetch', fetchMock)
    renderRoot('a')
    expect(await screen.findByRole('button', { name: 'n-a' })).toBeInTheDocument()
    expect(screen.getByText('Web of n-a')).toBeInTheDocument()
    // Assert the root param was passed in the /graph? request
    const graphCalls = fetchMock.mock.calls.filter((call) => {
      const url = call[0] instanceof Request ? call[0].url : String(call[0])
      return url.includes('/graph?')
    })
    expect(graphCalls.some((call) => {
      const url = call[0] instanceof Request ? call[0].url : String(call[0])
      return url.includes('root=a')
    })).toBe(true)
  })

  it('clicking a node opens the inspector', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/graph/overview': { truncated: false, nodes: [NODE('a')], edges: [] },
        '/entities/types': [],
        '/relationships/types': [],
      }),
    )
    renderOverview()
    const nodeButton = await screen.findByRole('button', { name: 'n-a' })
    await userEvent.click(nodeButton)
    expect(await screen.findByRole('heading', { name: 'n-a' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open entity' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/a',
    )
  })

  it('double-clicking a has_more node fires the expand request and the merged node appears', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/graph/overview': { truncated: false, nodes: [NODE('a', true)], edges: [] },
        '/graph?': { root: 'a', truncated: false, nodes: [NODE('a'), NODE('b')], edges: [] },
        '/entities/types': [],
        '/relationships/types': [],
      }),
    )
    renderOverview()
    const nodeButton = await screen.findByRole('button', { name: 'n-a' })
    await userEvent.dblClick(nodeButton)
    expect(await screen.findByRole('button', { name: 'n-b' })).toBeInTheDocument()
  })

  it('unchecking every relationship type shows the gating message', async () => {
    // Relationship-type checkboxes only render in root mode (the overview
    // graph doesn't filter by type — see GraphFilters' mode === 'root' gate).
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/graph/overview': { truncated: false, nodes: [], edges: [] },
        '/graph?': { root: 'a', truncated: false, nodes: [NODE('a')], edges: [] },
        '/entities/types': [],
        '/relationships/types': REL_TYPES,
      }),
    )
    renderRoot('a')
    await screen.findByRole('button', { name: 'n-a' })

    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'born in' }))

    expect(
      await screen.findByText(
        /no relationship types selected — pick at least one to draw the graph/i,
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'n-a' })).not.toBeInTheDocument()
  })

  it('a truncated payload renders the truncation pill', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/graph/overview': { truncated: true, nodes: [NODE('a')], edges: [] },
        '/entities/types': [],
        '/relationships/types': [],
      }),
    )
    renderOverview()
    expect(
      await screen.findByText('Showing the first 1 nodes — expand nodes to see more.'),
    ).toBeInTheDocument()
  })

  it('a root change whose fetch errors clears the stale graph instead of layering the error banner over it', async () => {
    let resolveRootFetch!: (r: Response) => void
    const heldRoot = new Promise<Response>((resolve) => {
      resolveRootFetch = resolve
    })
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url.includes('/graph?')) return heldRoot
      if (url.includes('/graph/overview'))
        return Promise.resolve(jsonResponse({ truncated: false, nodes: [NODE('a')], edges: [] }))
      if (url.includes('/entities/types')) return Promise.resolve(jsonResponse([]))
      if (url.includes('/relationships/types')) return Promise.resolve(jsonResponse([]))
      return Promise.resolve(jsonResponse([]))
    })
    vi.stubGlobal('fetch', fetchMock)
    renderOverview()

    const nodeButton = await screen.findByRole('button', { name: 'n-a' })
    await userEvent.click(nodeButton)
    await userEvent.click(screen.getByRole('button', { name: 'Focus here' }))

    // The new root's fetch is still in flight — the old overview graph must
    // already be gone (not left on screen underneath a skeleton).
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'n-a' })).not.toBeInTheDocument(),
    )

    resolveRootFetch(jsonResponse(null, 500))

    // Once the fetch settles as an error, the banner stands alone — not on
    // top of the old, no-longer-accurate interactive graph.
    expect(await screen.findByText('Could not load graph')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'n-a' })).not.toBeInTheDocument()
  })

  it('an empty overview renders the dashed empty state with an Entities link', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/graph/overview': { truncated: false, nodes: [], edges: [] },
        '/entities/types': [],
        '/relationships/types': [],
      }),
    )
    renderOverview()
    expect(
      await screen.findByText('Nothing to weave yet — create entities and relationships to see the web.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Entities' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities',
    )
  })
})
