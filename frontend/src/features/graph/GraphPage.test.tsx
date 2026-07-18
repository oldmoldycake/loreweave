import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import GraphPage from './GraphPage'

const { cyStub } = vi.hoisted(() => ({
  cyStub: {
    add: vi.fn(),
    elements: vi.fn(() => ({ remove: vi.fn() })),
    layout: vi.fn(() => ({ run: vi.fn() })),
    on: vi.fn(),
    style: vi.fn(),
    destroy: vi.fn(),
  },
}))
vi.mock('cytoscape', () => ({
  default: Object.assign(
    vi.fn(() => cyStub),
    { use: vi.fn() },
  ),
}))
vi.mock('cytoscape-fcose', () => ({ default: {} }))

const GRAPH = {
  root: 'e1',
  truncated: true,
  nodes: [
    { id: 'e1', name: 'Frodo', slug: 'frodo', entity_type_id: 't-person', has_more: false },
    { id: 'e2', name: 'The Shire', slug: 'the-shire', entity_type_id: 't-place', has_more: true },
  ],
  edges: [
    { id: 'r1', source: 'e1', target: 'e2', type_key: 'born-in', label: 'born in', is_directional: true },
  ],
}

function stubApi() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/graph')) return jsonResponse(GRAPH)
    if (url.includes('/entities/types')) return jsonResponse([])
    if (url.includes('/relationships/types')) return jsonResponse([])
    return jsonResponse([])
  })
}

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

function stubApiWithRelTypes() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/graph')) return jsonResponse(GRAPH)
    if (url.includes('/entities/types')) return jsonResponse([])
    if (url.includes('/relationships/types')) return jsonResponse(REL_TYPES)
    return jsonResponse([])
  })
}

function stubApiWithFailingExpand() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/graph') && url.includes('root=e2')) {
      return jsonResponse({}, 500)
    }
    if (url.includes('/graph')) return jsonResponse(GRAPH)
    if (url.includes('/entities/types')) return jsonResponse([])
    if (url.includes('/relationships/types')) return jsonResponse([])
    return jsonResponse([])
  })
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/graph" element={<GraphPage />} />
    </Routes>,
    { route: '/worlds/w1/graph?root=e1' },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('GraphPage', () => {
  it('loads the rooted graph, pushes elements to cytoscape, shows truncation', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    expect(await screen.findByText(/first 2 nodes/i)).toBeInTheDocument()
    expect(cyStub.add).toHaveBeenCalled()
    const urls = fetchMock.mock.calls.map((c) =>
      String(c[0] instanceof Request ? c[0].url : c[0]),
    )
    expect(urls.some((u) => u.includes('/graph') && u.includes('root=e1'))).toBe(true)
  })

  it('refetches with the chosen depth', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText(/first 2 nodes/i)
    await userEvent.click(screen.getByLabelText(/depth/i))
    await userEvent.click(await screen.findByRole('option', { name: '2' }))
    const urls = fetchMock.mock.calls.map((c) =>
      String(c[0] instanceof Request ? c[0].url : c[0]),
    )
    expect(urls.some((u) => u.includes('depth=2'))).toBe(true)
  })

  it('gates the graph query and shows a message when every relationship type is unchecked', async () => {
    const fetchMock = stubApiWithRelTypes()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText(/first 2 nodes/i)

    const depthCallsBefore = fetchMock.mock.calls.filter((c) =>
      String(c[0] instanceof Request ? c[0].url : c[0]).includes('depth='),
    ).length

    await userEvent.click(screen.getByRole('checkbox', { name: 'born in' }))

    expect(
      await screen.findByText(
        /no relationship types selected — pick at least one to draw the graph/i,
      ),
    ).toBeInTheDocument()

    const depthCallsAfter = fetchMock.mock.calls.filter((c) =>
      String(c[0] instanceof Request ? c[0].url : c[0]).includes('depth='),
    ).length
    expect(depthCallsAfter).toBe(depthCallsBefore)
  })

  it('surfaces expand-on-tap failures near the graph instead of an unhandled rejection', async () => {
    const fetchMock = stubApiWithFailingExpand()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText(/first 2 nodes/i)

    // cyStub.on accumulates calls across every test in this file (it's a module-level
    // stub, never cleared), so take the most recent 'tap'/'node' registration — the
    // one from this test's own mounted GraphPage instance.
    const tapCalls = cyStub.on.mock.calls.filter((c) => c[0] === 'tap' && c[1] === 'node')
    const handler = tapCalls.at(-1)?.[2] as ((evt: unknown) => void) | undefined
    expect(handler).toBeTypeOf('function')

    const evt = {
      target: {
        id: () => 'e2',
        data: (key: string) => ({ name: 'The Shire', hasMore: true })[key as 'name' | 'hasMore'],
      },
    }
    handler?.(evt)

    expect(await screen.findByText(/could not expand that node/i)).toBeInTheDocument()
  })

  it('discards an in-flight expand that resolves after the canvas was reset', async () => {
    let releaseExpand!: () => void
    const held = new Promise<void>((resolve) => { releaseExpand = resolve })
    const EXPANSION = {
      root: 'e2',
      truncated: false,
      nodes: [
        { id: 'e2', name: 'The Shire', slug: 'the-shire', entity_type_id: 't-place', has_more: false },
        { id: 'e3', name: 'Bilbo', slug: 'bilbo', entity_type_id: 't-person', has_more: false },
      ],
      edges: [],
    }
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url.includes('/graph') && url.includes('root=e2')) {
        await held // hold the expand open until the test releases it
        return jsonResponse(EXPANSION)
      }
      if (url.includes('/graph')) return jsonResponse(GRAPH)
      if (url.includes('/entities/types')) return jsonResponse([])
      if (url.includes('/relationships/types')) return jsonResponse([])
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText(/first 2 nodes/i)

    // Tap the expandable node — the expand request starts and hangs.
    const tapCalls = cyStub.on.mock.calls.filter((c) => c[0] === 'tap' && c[1] === 'node')
    const handler = tapCalls.at(-1)?.[2] as ((evt: unknown) => void) | undefined
    expect(handler).toBeTypeOf('function')
    handler?.({
      target: {
        id: () => 'e2',
        data: (key: string) => ({ name: 'The Shire', hasMore: true })[key as 'name' | 'hasMore'],
      },
    })

    // Reset the canvas while the expand is in flight: depth change → fresh root graph.
    await userEvent.click(screen.getByLabelText(/depth/i))
    await userEvent.click(await screen.findByRole('option', { name: '2' }))
    await screen.findByText(/first 2 nodes/i)

    // Let the stale expand land — its nodes must NOT merge into the new canvas.
    releaseExpand()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.getByText(/first 2 nodes/i)).toBeInTheDocument()
    expect(screen.queryByText(/first 3 nodes/i)).not.toBeInTheDocument()
  })
})
