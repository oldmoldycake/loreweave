import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse } from '../../test/helpers'
import type { PublicWorldOut } from '../../api/generated/types.gen'
import { ToastProvider } from '../../components/ui'
import { PublicWorldContext } from './publicWorld'
import PublicMapViewerPage from './PublicMapViewerPage'

const WORLD: PublicWorldOut = {
  name: 'Aria',
  slug: 'aria',
  description: '',
  entity_count: 2,
  types: [
    { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9' },
    { id: 't-place', key: 'place', name: 'Place', icon: 'map', color: '#a94e3e' },
  ],
  tags: [],
  calendar: null,
}

const MAP = {
  id: 'm1',
  name: 'Middle-earth',
  sort_order: 0,
  image_status: 'ready',
  width: 1000,
  height: 500,
  pin_count: 3,
}

// Public wire shape (PublicMapPinOut): target_map_id, no hidden_from_public,
// no nested target_map object — distinct from the private MapPinOut shape
// exercised by MapViewerPage.test.tsx.
const FRODO_PIN = {
  id: 'p-frodo',
  x: 0.3,
  y: 0.3,
  label: null,
  entity: {
    id: 'e-frodo',
    slug: 'frodo',
    name: 'Frodo',
    summary: 'A hobbit',
    entity_type_id: 't-person',
    tags: [],
    portrait_media_id: null,
  },
  target_map_id: null,
}
const LABEL_PIN = { id: 'p-label', x: 0.9, y: 0.1, label: 'Old Forest', entity: null, target_map_id: null }
const LINK_PIN = { id: 'p-link', x: 0.6, y: 0.6, label: null, entity: null, target_map_id: 'm2' }
const ALL_PINS = [FRODO_PIN, LABEL_PIN, LINK_PIN]

function stubApi({ pins = ALL_PINS }: { pins?: unknown[] } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('/api/public/aria/maps/m1/pins')) return jsonResponse(pins)
    if (url.endsWith('/api/public/aria/maps/m1')) return jsonResponse(MAP)
    return jsonResponse([])
  })
}

function renderPage(route = '/p/aria/maps/m1') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <PublicWorldContext.Provider value={WORLD}>
            <Routes>
              <Route path="/p/:worldSlug/maps/:mapId" element={<PublicMapViewerPage />} />
            </Routes>
          </PublicWorldContext.Provider>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('PublicMapViewerPage', () => {
  it('renders pins from the public wire shape (target_map_id, no hidden flag)', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByRole('button', { name: 'Frodo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Old Forest' })).toBeInTheDocument()
    // LINK_PIN carries only target_map_id (no target_map.name) — toCanvasPins
    // falls back to the generic "Map link" label for it.
    expect(screen.getByRole('button', { name: 'Map link' })).toBeInTheDocument()
  })

  it('the entity popover link points at /p/{worldSlug}/e/{entitySlug}', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Frodo' }))
    const dialog = await screen.findByRole('dialog', { name: 'Frodo' })
    expect(within(dialog).getByRole('link', { name: /open entity/i })).toHaveAttribute(
      'href',
      '/p/aria/e/frodo',
    )
  })

  it('a ?pin= deep link selects the pin and opens its popover', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage('/p/aria/maps/m1?pin=p-frodo')
    const dialog = await screen.findByRole('dialog', { name: 'Frodo' })
    expect(within(dialog).getByRole('link', { name: /open entity/i })).toHaveAttribute(
      'href',
      '/p/aria/e/frodo',
    )
  })

  it('renders no Add-pin, Edit-pin, or other editor chrome anywhere', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Frodo' }))
    await screen.findByRole('dialog', { name: 'Frodo' })
    expect(screen.queryByRole('button', { name: /add pin/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /edit pin/i })).not.toBeInTheDocument()
  })
})
