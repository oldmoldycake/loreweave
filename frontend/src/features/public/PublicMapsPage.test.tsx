import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useParams } from 'react-router'
import { render, screen } from '@testing-library/react'
import { jsonResponse } from '../../test/helpers'
import type { PublicWorldOut } from '../../api/generated/types.gen'
import { PublicWorldContext } from './publicWorld'
import PublicMapsPage from './PublicMapsPage'

const WORLD: PublicWorldOut = {
  name: 'Aria',
  slug: 'aria',
  description: '',
  mood: 'ember',
  entity_count: 2,
  types: [],
  tags: [],
  calendar: null,
  cover_version: null,
}

const OVERWORLD = { id: 'm1', name: 'Overworld', sort_order: 0, image_status: 'ready', image_version: 'v1', width: 1000, height: 500, feature_count: 3 }
const UNDERDARK = { id: 'm2', name: 'Underdark', sort_order: 1, image_status: 'pending', image_version: 'v2', width: 800, height: 800, feature_count: 0 }

function ViewerStub() {
  const { mapId } = useParams()
  return <p>Viewer for {mapId}</p>
}

function stubApi(maps: unknown[]) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('/api/public/aria/maps')) return jsonResponse(maps)
    return jsonResponse([])
  })
}

function renderPage(route = '/p/aria/maps') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <PublicWorldContext.Provider value={WORLD}>
          <Routes>
            <Route path="/p/:worldSlug/maps" element={<PublicMapsPage />} />
            <Route path="/p/:worldSlug/maps/:mapId" element={<ViewerStub />} />
          </Routes>
        </PublicWorldContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('PublicMapsPage', () => {
  it('renders a card per map with a ready thumb, a processing badge, and pin counts', async () => {
    vi.stubGlobal('fetch', stubApi([OVERWORLD, UNDERDARK]))
    renderPage()

    const overworldThumb = await screen.findByRole('img', { name: 'Overworld' })
    expect(overworldThumb).toHaveAttribute('src', '/api/public/aria/maps/m1/thumb?v=v1')
    expect(overworldThumb.closest('a')).toHaveAttribute('href', '/p/aria/maps/m1')
    expect(screen.getByText('3 features')).toBeInTheDocument()
    expect(screen.getByText('0 features')).toBeInTheDocument()
    expect(screen.getByText('Processing')).toBeInTheDocument()
    // Underdark is still processing — no ready thumb to show yet.
    expect(screen.queryByRole('img', { name: 'Underdark' })).not.toBeInTheDocument()
  })

  it('auto-forwards to the single map when the world has exactly one', async () => {
    vi.stubGlobal('fetch', stubApi([OVERWORLD]))
    renderPage()
    expect(await screen.findByText('Viewer for m1')).toBeInTheDocument()
  })

  it('shows an empty state with no add-map affordance when the world has no maps', async () => {
    vi.stubGlobal('fetch', stubApi([]))
    renderPage()
    expect(await screen.findByText('No maps to show yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /add map/i })).not.toBeInTheDocument()
  })

  it('renders no add/rename/replace/delete editor chrome anywhere', async () => {
    vi.stubGlobal('fetch', stubApi([OVERWORLD, UNDERDARK]))
    renderPage()
    await screen.findByRole('img', { name: 'Overworld' })
    expect(
      screen.queryByRole('button', { name: /add map|rename|replace|delete/i }),
    ).not.toBeInTheDocument()
  })
})
