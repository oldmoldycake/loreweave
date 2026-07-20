import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import MapViewerPage from './MapViewerPage'

const WORLD_BASE = {
  id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}
const MAP = {
  id: 'm1', name: 'Middle-earth', sort_order: 0, filename: 'map.png', content_type: 'image/png',
  size_bytes: 111, width: 1000, height: 500, image_status: 'ready',
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}
const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9',
    is_builtin: true, sort_order: 0 },
  { id: 't-place', key: 'place', name: 'Place', icon: 'map', color: '#a94e3e',
    is_builtin: true, sort_order: 1 },
]
const FRODO_PIN = {
  id: 'p-frodo', map_id: 'm1', x: 0.3, y: 0.3, label: null, hidden_from_public: false,
  entity: {
    id: 'e-frodo', name: 'Frodo', slug: 'frodo', entity_type_id: 't-person',
    summary: 'A hobbit', portrait_media_id: null, portrait_thumb_ready: false,
  },
  target_map: null,
}
const GONDOR_PIN = {
  id: 'p-gondor', map_id: 'm1', x: 0.6, y: 0.6, label: null, hidden_from_public: false,
  entity: {
    id: 'e-gondor', name: 'Gondor', slug: 'gondor', entity_type_id: 't-place',
    summary: '', portrait_media_id: null, portrait_thumb_ready: false,
  },
  target_map: null,
}
const LABEL_PIN = {
  id: 'p-label', map_id: 'm1', x: 0.9, y: 0.1, label: 'Old Forest',
  hidden_from_public: false, entity: null, target_map: null,
}
const ALL_PINS = [FRODO_PIN, GONDOR_PIN, LABEL_PIN]

function stubApi({ role = 'owner', pins = ALL_PINS }: { role?: string; pins?: unknown[] } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    const method = req?.method ?? 'GET'
    if (url.endsWith('/api/worlds/w1')) return jsonResponse({ ...WORLD_BASE, role })
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1/pins')) return jsonResponse(pins)
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1')) return jsonResponse(MAP)
    if (url.endsWith('/entities/types')) return jsonResponse(TYPES)
    if (method === 'GET' && url.endsWith('/worlds/w1/maps')) return jsonResponse([{ ...MAP, pin_count: 3 }])
    if (method === 'PATCH' && url.includes('/pins/')) return jsonResponse({ ...FRODO_PIN, x: 0.5, y: 0.5 })
    if (method === 'POST' && url.endsWith('/pins')) return jsonResponse({ ...FRODO_PIN, id: 'p-new' }, 201)
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

function renderPage(route = '/worlds/w1/maps/m1') {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/maps/:mapId" element={<MapViewerPage />} />
    </Routes>,
    { route },
  )
}

describe('MapViewerPage', () => {
  it('renders pins on the canvas once the stubbed fetches resolve', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByRole('button', { name: 'Frodo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Gondor' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Old Forest' })).toBeInTheDocument()
  })

  it('a ?pin= deep link selects the pin and opens its popover', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage('/worlds/w1/maps/m1?pin=p-frodo')
    const dialog = await screen.findByRole('dialog', { name: 'Frodo' })
    expect(within(dialog).getByRole('link', { name: /open entity/i })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/e-frodo',
    )
  })

  it('the type filter hides filtered-out entity pins but never map/label pins', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByRole('button', { name: 'Frodo' })
    expect(screen.getByRole('button', { name: 'Gondor' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Person' }))

    expect(screen.getByRole('button', { name: 'Frodo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Old Forest' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Gondor' })).not.toBeInTheDocument()
  })

  it('"Add pin" then a canvas click opens PinEditor in create mode with the placed coords', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByRole('button', { name: 'Frodo' })

    await userEvent.click(screen.getByRole('button', { name: 'Add pin' }))
    // d3-zoom attaches its own mousedown-based pan/drag listener to the
    // canvas container — userEvent.click's full pointer-event sequence
    // trips it up in jsdom (same reason MapCanvas.test.tsx's own background-
    // click cases use fireEvent.click, not userEvent.click).
    fireEvent.click(screen.getByTestId('map-canvas'), { clientX: 100, clientY: 100 })

    const draftDialog = await screen.findByRole('dialog', { name: 'New pin' })
    // The popover (and this PinEditor) renders INSIDE MapCanvas's own zoom
    // container, which has d3-zoom's mousedown listener attached — userEvent's
    // full pointer-event sequence bubbles a mousedown up into it and crashes
    // in jsdom (d3-drag's nodrag() reads a null ownerDocument). fireEvent
    // sidesteps that by dispatching only the event each helper needs.
    fireEvent.change(within(draftDialog).getByLabelText('pin label'), {
      target: { value: 'Watchtower' },
    })
    fireEvent.click(within(draftDialog).getByRole('button', { name: 'Add pin' }))

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        (c) =>
          c[0] instanceof Request && c[0].method === 'POST' && c[0].url.endsWith('/pins'),
      )
      expect(call).toBeTruthy()
    })
    const postReq = fetchMock.mock.calls
      .map((c) => c[0])
      .find((r): r is Request => r instanceof Request && r.method === 'POST' && r.url.endsWith('/pins'))!
    const body = await postReq.clone().json()
    expect(body.label).toBe('Watchtower')
    expect(typeof body.x).toBe('number')
    expect(typeof body.y).toBe('number')
    expect(body.x).toBeGreaterThanOrEqual(0)
    expect(body.x).toBeLessThanOrEqual(1)
  })

  it('offers no editor chrome to viewers', async () => {
    vi.stubGlobal('fetch', stubApi({ role: 'viewer' }))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Frodo' }))
    await screen.findByRole('dialog', { name: 'Frodo' })
    expect(screen.queryByRole('button', { name: 'Add pin' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /edit pin/i })).not.toBeInTheDocument()
  })
})
