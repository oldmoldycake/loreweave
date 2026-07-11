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
    await userEvent.selectOptions(screen.getByLabelText(/depth/i), '2')
    const urls = fetchMock.mock.calls.map((c) =>
      String(c[0] instanceof Request ? c[0].url : c[0]),
    )
    expect(urls.some((u) => u.includes('depth=2'))).toBe(true)
  })
})
