import { Profiler } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router'
import { listMapFeaturesQueryKey } from '../../api/generated/@tanstack/react-query.gen'
import type { MapFeatureOut } from '../../api/generated/types.gen'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { ToastProvider } from '../../components/ui'
import { MAP_POLL_MAX_ATTEMPTS, MAP_POLL_MS } from './mapPolling'
import MapViewerPage from './MapViewerPage'
import App from '../../App'

const WORLD_BASE = {
  id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}
const MAP = {
  id: 'm1', name: 'Middle-earth', sort_order: 0, filename: 'map.png', content_type: 'image/png',
  size_bytes: 111, width: 1000, height: 500, image_status: 'ready', image_version: 'v1',
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}
const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9',
    is_builtin: true, sort_order: 0 },
  { id: 't-place', key: 'place', name: 'Place', icon: 'map', color: '#a94e3e',
    is_builtin: true, sort_order: 1 },
]
const FRODO_PIN = {
  id: 'p-frodo', map_id: 'm1', kind: 'pin', geometry: { x: 0.3, y: 0.3 }, style: {},
  group_id: null, sort_order: 0, label: null, hidden_from_public: false,
  entity: {
    id: 'e-frodo', name: 'Frodo', slug: 'frodo', entity_type_id: 't-person',
    summary: 'A hobbit', portrait_media_id: null, portrait_thumb_ready: false,
  },
  target_map: null,
}
const GONDOR_PIN = {
  id: 'p-gondor', map_id: 'm1', kind: 'pin', geometry: { x: 0.6, y: 0.6 }, style: {},
  group_id: null, sort_order: 0, label: null, hidden_from_public: false,
  entity: {
    id: 'e-gondor', name: 'Gondor', slug: 'gondor', entity_type_id: 't-place',
    summary: '', portrait_media_id: null, portrait_thumb_ready: false,
  },
  target_map: null,
}
const LABEL_PIN = {
  id: 'p-label', map_id: 'm1', kind: 'pin', geometry: { x: 0.9, y: 0.1 }, style: {},
  group_id: null, sort_order: 0, label: 'Old Forest',
  hidden_from_public: false, entity: null, target_map: null,
}
const ALL_PINS = [FRODO_PIN, GONDOR_PIN, LABEL_PIN]

// A second map, plus a pin on m1 that links to it — for the map-link
// "Open map" navigation test below.
const UNDERDARK_MAP = {
  id: 'm2', name: 'Underdark', sort_order: 1, filename: 'underdark.png', content_type: 'image/png',
  size_bytes: 90, width: 800, height: 800, image_status: 'ready', image_version: 'v1',
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}
const LINK_PIN = {
  id: 'p-link', map_id: 'm1', kind: 'pin', geometry: { x: 0.5, y: 0.5 }, style: {},
  group_id: null, sort_order: 0, label: null, hidden_from_public: false,
  entity: null, target_map: { id: 'm2', name: 'Underdark' },
}

function stubApi({ role = 'owner', pins = ALL_PINS }: { role?: string; pins?: unknown[] } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    const method = req?.method ?? 'GET'
    if (url.endsWith('/api/worlds/w1')) return jsonResponse({ ...WORLD_BASE, role })
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1/features')) return jsonResponse(pins)
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1')) return jsonResponse(MAP)
    if (url.endsWith('/entities/types')) return jsonResponse(TYPES)
    if (method === 'GET' && url.endsWith('/worlds/w1/maps')) return jsonResponse([{ ...MAP, feature_count: 3 }])
    if (method === 'PATCH' && url.includes('/features/')) return jsonResponse({ ...FRODO_PIN, geometry: { x: 0.5, y: 0.5 } })
    if (method === 'POST' && url.endsWith('/features')) return jsonResponse({ ...FRODO_PIN, id: 'p-new' }, 201)
    return jsonResponse([])
  })
}

// Serves both m1 (with an extra map-link pin) and m2 — only used by the
// "Open map" navigation test, which needs a second map to navigate into.
function stubApiWithLinkedMap() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    const method = req?.method ?? 'GET'
    if (url.endsWith('/api/worlds/w1')) return jsonResponse({ ...WORLD_BASE, role: 'owner' })
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1/features'))
      return jsonResponse([...ALL_PINS, LINK_PIN])
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m2/features')) return jsonResponse([])
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1')) return jsonResponse(MAP)
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m2')) return jsonResponse(UNDERDARK_MAP)
    if (url.endsWith('/entities/types')) return jsonResponse(TYPES)
    if (method === 'GET' && url.endsWith('/worlds/w1/maps'))
      return jsonResponse([{ ...MAP, feature_count: 4 }, { ...UNDERDARK_MAP, feature_count: 0 }])
    return jsonResponse([])
  })
}

// Superset of stubApiWithLinkedMap: also serves /api/auth/me and the
// /api/worlds list — the endpoints RequireAuth and WorldTabBar hit when the
// REAL App shell mounts around the viewer. Only used by the App-level
// regression test below, which renders <App/> (not MapViewerPage directly)
// so the test has an actual runtime dependency on App.tsx's route keying.
function stubAppApi() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    const method = req?.method ?? 'GET'
    if (url.endsWith('/api/auth/me'))
      return jsonResponse({ id: 'u1', email: 'ana@example.com', display_name: 'Ana' })
    if (url.endsWith('/api/worlds')) return jsonResponse([{ ...WORLD_BASE, role: 'owner' }])
    if (url.endsWith('/api/worlds/w1')) return jsonResponse({ ...WORLD_BASE, role: 'owner' })
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1/features'))
      return jsonResponse([...ALL_PINS, LINK_PIN])
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m2/features')) return jsonResponse([])
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1')) return jsonResponse(MAP)
    if (method === 'GET' && url.endsWith('/worlds/w1/maps/m2')) return jsonResponse(UNDERDARK_MAP)
    if (url.endsWith('/entities/types')) return jsonResponse(TYPES)
    if (method === 'GET' && url.endsWith('/worlds/w1/maps'))
      return jsonResponse([{ ...MAP, feature_count: 4 }, { ...UNDERDARK_MAP, feature_count: 0 }])
    return jsonResponse([])
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function renderPage(route = '/worlds/w1/maps/m1') {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/maps/:mapId" element={<MapViewerPage />} />
    </Routes>,
    { route },
  )
}

// Like renderPage, but hands back the QueryClient so a test can read the
// listMapPins cache directly (to observe an optimistic update / rollback).
function renderPageWithClient(route = '/worlds/w1/maps/m1') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path="/worlds/:worldId/maps/:mapId" element={<MapViewerPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { queryClient, ...utils }
}

const FEATURES_KEY = listMapFeaturesQueryKey({ path: { world_id: 'w1', map_id: 'm1' } })

// Drag Frodo's pin to viewport (400,300). On the 800x600 jsdom fallback with
// a 1000x500 map at fit zoom, toNormalized(400,300) is exactly {x:0.5,y:0.5}.
function dragFrodoToCenter() {
  const btn = screen.getByRole('button', { name: 'Frodo' })
  fireEvent.pointerDown(btn, { clientX: 259, clientY: 230 })
  fireEvent.pointerMove(btn, { clientX: 400, clientY: 300 }) // past MOVE_THRESHOLD
  fireEvent.pointerUp(btn, { clientX: 400, clientY: 300 })
}

function LocationDebug() {
  const location = useLocation()
  return <div data-testid="location-pathname">{location.pathname}</div>
}

// Manual composition (not renderWithProviders) so LocationDebug can sit
// alongside <Routes>, inside the same MemoryRouter — needed to assert the
// actual navigated-to path, not just rendered content.
function renderPageWithLocationDebug(route = '/worlds/w1/maps/m1') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <LocationDebug />
          <Routes>
            <Route path="/worlds/:worldId/maps/:mapId" element={<MapViewerPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

// A router-aware control (same purpose as LocationDebug above) that lets a
// test drive a real "browser Back" navigation. window.history is jsdom's
// own native history — MemoryRouter never listens to it, it keeps its own
// separate in-memory stack — so window.history.back() would be a no-op
// here. navigate(-1) drives MemoryRouter's actual history instead.
function GoBack() {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => navigate(-1)}>
      go back
    </button>
  )
}

describe('MapViewerPage', () => {
  it('shows the version of the image that the map has now', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    const canvas = await screen.findByTestId('map-canvas')
    expect(canvas.querySelector('img')).toHaveAttribute('src', '/api/worlds/w1/maps/m1/render?v=v1')
  })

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

    // The type filter is now a Filters button + checkbox popover (GraphFilters
    // mirror), not a naked chip row — open it, then toggle Person to filter
    // down to person-typed pins (Gondor is a Place, so it drops out).
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Person' }))

    expect(screen.getByRole('button', { name: 'Frodo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Old Forest' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Gondor' })).not.toBeInTheDocument()
  })

  // The two PinEditor form cases that stood here are gone with the component:
  // creating a pin is now the pin tool clicking, covered by "places a pin in
  // one click with the pin tool" below, and its fields by FeatureInspector's
  // own tests.

  it('offers no editor chrome to viewers', async () => {
    vi.stubGlobal('fetch', stubApi({ role: 'viewer' }))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Frodo' }))
    await screen.findByRole('dialog', { name: 'Frodo' })
    expect(screen.queryByRole('button', { name: 'Add pin' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /edit pin/i })).not.toBeInTheDocument()
  })

  it('"Open map" on a map-link pin navigates to the target map at an absolute path and carries the origin into the breadcrumb', async () => {
    vi.stubGlobal('fetch', stubApiWithLinkedMap())
    renderPageWithLocationDebug()

    await userEvent.click(await screen.findByRole('button', { name: 'Underdark' }))
    const dialog = await screen.findByRole('dialog', { name: 'Underdark' })
    // The popover renders INSIDE MapCanvas's own zoom container, which has
    // d3-zoom's mousedown listener attached — userEvent's full pointer-event
    // sequence bubbles a mousedown up into it and crashes in jsdom (same
    // reason the "Add pin" test above uses fireEvent for its PinEditor
    // interactions instead of userEvent).
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open map' }))

    // Absolute path, not `../m2` — maps/:mapId is a SIBLING route, not
    // nested (see mapTrail.tsx's useMapTrail docstring for why a relative
    // nav would 404 here).
    await waitFor(() =>
      expect(screen.getByTestId('location-pathname').textContent).toBe('/worlds/w1/maps/m2'),
    )
    const breadcrumb = await screen.findByRole('navigation', { name: 'Map breadcrumb' })
    expect(within(breadcrumb).getByRole('link', { name: 'Middle-earth' })).toHaveAttribute(
      'href',
      '/worlds/w1/maps/m1',
    )
    expect(within(breadcrumb).getByText('Underdark')).toBeInTheDocument()
  })

  // The route-keying regression guard moved to "does not carry a half-drawn
  // shape across a map change" in the drawing suite below — same App.tsx
  // key={mapId} dependency, now expressed through the tool that replaced the
  // draft pin.

  it('optimistically moves the pin in the listMapPins cache before the server responds', async () => {
    // Hold the PATCH open so the optimistic cache write can be observed with
    // no refetch racing in to overwrite it.
    let resolvePatch!: (r: Response) => void
    const patch = new Promise<Response>((res) => {
      resolvePatch = res
    })
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : null
      const url = String(req ? req.url : input)
      const method = req?.method ?? 'GET'
      if (url.endsWith('/api/worlds/w1')) return jsonResponse({ ...WORLD_BASE, role: 'owner' })
      if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1/features')) return jsonResponse(ALL_PINS)
      if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1')) return jsonResponse(MAP)
      if (url.endsWith('/entities/types')) return jsonResponse(TYPES)
      if (method === 'GET' && url.endsWith('/worlds/w1/maps'))
        return jsonResponse([{ ...MAP, feature_count: 3 }])
      if (method === 'PATCH' && url.includes('/features/')) return patch
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)
    const { queryClient } = renderPageWithClient()
    await screen.findByRole('button', { name: 'Frodo' })

    dragFrodoToCenter()

    const frodo = () =>
      (queryClient.getQueryData(FEATURES_KEY) as MapFeatureOut[] | undefined)?.find(
        (f) => f.id === 'p-frodo',
      )
    await waitFor(() => {
      expect(frodo()?.geometry.x).toBeCloseTo(0.5)
      expect(frodo()?.geometry.y).toBeCloseTo(0.5)
    })

    // Let the mutation settle; the invalidation refetch reconciles to the
    // (stubbed) stored coords.
    await act(async () => {
      resolvePatch(jsonResponse({ ...FRODO_PIN, geometry: { x: 0.5, y: 0.5 } }))
    })
    await waitFor(() => expect(frodo()?.geometry.x).toBeCloseTo(0.3))
  })

  it('rolls the pin back in the cache and toasts when the move fails', async () => {
    // First features GET seeds the cache; the post-error invalidation refetch never
    // resolves, so a reverted cache proves the onError rollback ran (not a
    // server reconcile).
    let featureGets = 0
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : null
      const url = String(req ? req.url : input)
      const method = req?.method ?? 'GET'
      if (url.endsWith('/api/worlds/w1')) return jsonResponse({ ...WORLD_BASE, role: 'owner' })
      if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1/features')) {
        featureGets += 1
        return featureGets === 1 ? jsonResponse(ALL_PINS) : new Promise<Response>(() => {})
      }
      if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1')) return jsonResponse(MAP)
      if (url.endsWith('/entities/types')) return jsonResponse(TYPES)
      if (method === 'GET' && url.endsWith('/worlds/w1/maps'))
        return jsonResponse([{ ...MAP, feature_count: 3 }])
      if (method === 'PATCH' && url.includes('/features/')) return jsonResponse({ detail: 'no' }, 500)
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)
    const { queryClient } = renderPageWithClient()
    await screen.findByRole('button', { name: 'Frodo' })

    const frodo = () =>
      (queryClient.getQueryData(FEATURES_KEY) as MapFeatureOut[] | undefined)?.find(
        (f) => f.id === 'p-frodo',
      )

    dragFrodoToCenter()

    expect(await screen.findByText('no')).toBeInTheDocument() // the server's reason
    await waitFor(() => expect(frodo()?.geometry.x).toBeCloseTo(0.3))
    expect(frodo()?.geometry.y).toBeCloseTo(0.3)
  })

  it('gives up polling a still-pending map after the attempt cap and shows a reload hint', async () => {
    const pendingMap = { ...MAP, image_status: 'pending' }
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : null
      const url = String(req ? req.url : input)
      const method = req?.method ?? 'GET'
      if (url.endsWith('/api/worlds/w1')) return jsonResponse({ ...WORLD_BASE, role: 'owner' })
      if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1/features')) return jsonResponse([])
      if (method === 'GET' && url.endsWith('/worlds/w1/maps/m1')) return jsonResponse(pendingMap)
      if (url.endsWith('/entities/types')) return jsonResponse([])
      if (method === 'GET' && url.endsWith('/worlds/w1/maps'))
        return jsonResponse([{ ...pendingMap, feature_count: 0 }])
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)
    // Fake timers from before mount, never touched by real time again until
    // afterEach: the FIRST refetchInterval reschedule happens as a side
    // effect of the initial fetch settling, so if fake timers were installed
    // only after that (e.g. after an initial `findByText`), that first
    // reschedule would already be a real, unadvanceable setTimeout.
    vi.useFakeTimers()
    renderPage()

    // The initial fetch itself isn't timer-gated — flush its promise chain
    // and the resulting render (findByText's own polling uses setInterval,
    // which would be faked too, so it can't be used here).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText('Processing map image…')).toBeInTheDocument()

    const mapGetCallCount = () =>
      fetchMock.mock.calls.filter((c) => {
        const req = c[0]
        const url = req instanceof Request ? req.url : String(req)
        const method = req instanceof Request ? req.method : 'GET'
        return method === 'GET' && url.endsWith('/worlds/w1/maps/m1')
      }).length

    // The map's image_status never flips off 'pending' — advance well past
    // MAP_POLL_MAX_ATTEMPTS worth of 2s polls so the shared cap kicks in.
    // One poll per `act()` call, not one giant advance: collapsing all ~95
    // rounds into a single advance trips React's nested-update-depth guard,
    // since fake-timer ticks never yield back to a real event-loop turn.
    for (let i = 0; i < MAP_POLL_MAX_ATTEMPTS + 5; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(MAP_POLL_MS)
      })
    }

    expect(screen.getByText('Still processing. Reload to check again.')).toBeInTheDocument()
    expect(screen.queryByText('Processing map image…')).not.toBeInTheDocument()
    const settledCount = mapGetCallCount()

    // No further polling once given up — the interval callback keeps
    // returning false, so advancing more time adds no more requests.
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(MAP_POLL_MS)
      })
    }
    expect(mapGetCallCount()).toBe(settledCount)
  })
})

// ---------------------------------------------------------------------------
// v2.0 drawing: tools, snapping, border borrowing, groups, the inspector.
// ---------------------------------------------------------------------------

// A neighbouring region whose left edge runs down x=0.5, with corners at
// (0.5, 0.2) and (0.5, 0.8) — the border a second nation should borrow.
const NEIGHBOUR = {
  id: 'f-neighbour',
  map_id: 'm1',
  kind: 'region',
  group_id: 'g1',
  label: 'Valdric',
  geometry: {
    rings: [
      [
        [0.5, 0.2],
        [0.9, 0.2],
        [0.9, 0.8],
        [0.5, 0.8],
      ],
    ],
  },
  style: {},
  sort_order: 0,
  hidden_from_public: false,
  entity: null,
  target_map: null,
}
const GROUP = {
  id: 'g1',
  name: 'Political',
  color: '#c94f4f',
  fill: 'band',
  sort_order: 0,
  hidden_from_public: false,
}

/** Collects mutating requests as they happen. The generated client calls
 * `fetch(new Request(...))`, so both url and method come off the Request. */
function mockRoutes({ features = [NEIGHBOUR] as unknown[], groups = [GROUP] as unknown[], role = 'owner' } = {}) {
  const posted: { url: string; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : null
      const url = String(req ? req.url : input)
      const method = req?.method ?? 'GET'
      if (method === 'POST' || method === 'PATCH' || method === 'DELETE') {
        posted.push({ url, body: req ? await req.clone().json().catch(() => null) : null })
        return jsonResponse({ ...NEIGHBOUR, id: 'f-new' }, 201)
      }
      if (url.includes('/maps/m1/features')) return jsonResponse(features)
      if (url.includes('/map-groups')) return jsonResponse(groups)
      if (url.endsWith('/api/worlds/w1')) return jsonResponse({ ...WORLD_BASE, role })
      if (url.includes('/maps/m1')) return jsonResponse(MAP)
      if (url.endsWith('/maps')) return jsonResponse([{ ...MAP, feature_count: 1 }])
      if (url.includes('/entities/types')) return jsonResponse(TYPES)
      return jsonResponse([])
    }),
  )
  return posted
}

// jsdom gives the canvas a zero-sized bounding rect, so MapCanvas falls back to
// an 800x600 viewport: this 1000x500 map fits at k=0.704 offset by (48, 124).
// Project through that rather than through getBoundingClientRect (all zeros),
// inverting exactly what MapCanvas.toNormalized does.
const FIT_K = Math.min(1, Math.min((800 - 96) / 1000, (600 - 96) / 500))
const FIT_TX = 400 - (FIT_K * 1000) / 2
const FIT_TY = 300 - (FIT_K * 500) / 2

function clickAt(normX: number, normY: number, opts: MouseEventInit = {}) {
  fireEvent.click(screen.getByTestId('map-canvas'), {
    clientX: FIT_TX + FIT_K * normX * 1000,
    clientY: FIT_TY + FIT_K * normY * 500,
    ...opts,
  })
}

describe('MapViewerPage drawing', () => {
  it('shows the sidebar to an editor and not to a viewer', async () => {
    mockRoutes({ role: 'owner' })
    renderPage()
    expect(await screen.findByRole('complementary', { name: /map tools/i })).toBeInTheDocument()
    // the type filter stays for BOTH roles — different axis from group visibility
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument()
    cleanup()
    mockRoutes({ role: 'viewer' })
    renderPage()
    await screen.findByTestId('map-canvas')
    await waitFor(() =>
      expect(screen.queryByRole('complementary', { name: /map tools/i })).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument()
  })

  it('draws a region: R, three clicks, Enter — one POST with three ring points', async () => {
    const posted = mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    fireEvent.keyDown(window, { key: 'r' })
    clickAt(0.1, 0.1, { altKey: true })
    clickAt(0.3, 0.1, { altKey: true })
    clickAt(0.3, 0.3, { altKey: true })
    fireEvent.keyDown(window, { key: 'Enter' })
    await waitFor(() => expect(posted).toHaveLength(1))
    const body = posted[0].body as { kind: string; geometry: { rings: number[][][] } }
    expect(posted[0].url).toContain('/maps/m1/features')
    expect(body.kind).toBe('region')
    expect(body.geometry.rings[0]).toHaveLength(3)
  })

  it('Escape abandons the shape without POSTing', async () => {
    const posted = mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    fireEvent.keyDown(window, { key: 'r' })
    clickAt(0.1, 0.1, { altKey: true })
    clickAt(0.3, 0.1, { altKey: true })
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(posted).toHaveLength(0)
    expect(document.querySelector('[data-draft-path]')).toBeNull()
  })

  it('Backspace drops the last vertex', async () => {
    mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    fireEvent.keyDown(window, { key: 'r' })
    clickAt(0.1, 0.1, { altKey: true })
    clickAt(0.3, 0.1, { altKey: true })
    expect(document.querySelectorAll('[data-draft-vertex]')).toHaveLength(2)
    fireEvent.keyDown(window, { key: 'Backspace' })
    expect(document.querySelectorAll('[data-draft-vertex]')).toHaveLength(1)
  })

  it('says how to draw, and how to finish', async () => {
    mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'l' })
    expect(screen.getByRole('status')).toHaveTextContent('Click to place corners, or hold and drag')
    clickAt(0.1, 0.1, { altKey: true })
    expect(screen.getByRole('status')).toHaveTextContent('Enter or a double-click finishes it.')
    fireEvent.keyDown(window, { key: 'p' })
    expect(screen.getByRole('status')).toHaveTextContent('Click where the pin goes.')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('finishes a line on a double-click, without a corner for the second click', async () => {
    const posted = mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    fireEvent.keyDown(window, { key: 'l' })
    clickAt(0.1, 0.1, { altKey: true, detail: 1 })
    clickAt(0.1, 0.1, { altKey: true, detail: 2 }) // too short to be a line yet
    clickAt(0.3, 0.1, { altKey: true, detail: 1 })
    clickAt(0.3, 0.1, { altKey: true, detail: 2 })
    await waitFor(() => expect(posted).toHaveLength(1))
    expect((posted[0].body as { geometry: { pts: unknown[] } }).geometry.pts).toHaveLength(2)
  })

  it('closes a region that was traced all the way round', async () => {
    const posted = mockRoutes()
    renderPage()
    const canvas = await screen.findByTestId('map-canvas')
    fireEvent.keyDown(window, { key: 'r' })
    const point = (x: number, y: number) => ({
      clientX: FIT_TX + FIT_K * x * 1000, clientY: FIT_TY + FIT_K * y * 500, altKey: true,
    })
    fireEvent.pointerDown(canvas, point(0.1, 0.1))
    for (const [x, y] of [[0.2, 0.1], [0.3, 0.1], [0.3, 0.3], [0.1, 0.3]])
      fireEvent.pointerMove(canvas, point(x, y))
    fireEvent.pointerMove(canvas, point(0.101, 0.105))
    fireEvent.pointerUp(canvas, point(0.101, 0.105))
    await waitFor(() => expect(posted).toHaveLength(1))
    const { rings } = (posted[0].body as { geometry: { rings: number[][][] } }).geometry
    expect(rings[0]).toHaveLength(4) // the end isn't a corner of its own
  })

  it('keeps a drawn shape when saving it fails, to try again', async () => {
    const posted = mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    const online = fetch
    let refused = 0
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => {
      if (input.method !== 'POST') return online(input)
      refused += 1
      return jsonResponse({ detail: 'Try later' }, 503)
    }))
    fireEvent.keyDown(window, { key: 'l' })
    clickAt(0.1, 0.1, { altKey: true })
    clickAt(0.3, 0.1, { altKey: true })
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.keyDown(window, { key: 'Enter' }) // already on its way
    expect(await screen.findByText('Try later')).toBeInTheDocument()
    expect(refused).toBe(1)
    expect(document.querySelectorAll('[data-draft-vertex]')).toHaveLength(2)

    vi.stubGlobal('fetch', online)
    fireEvent.keyDown(window, { key: 'Enter' })
    await waitFor(() => expect(posted).toHaveLength(1))
    await waitFor(() => expect(document.querySelector('[data-draft]')).toBeNull())
  })

  it('puts the last feature away, name saved, when the next one is drawn', async () => {
    const posted = mockRoutes()
    renderPage('/worlds/w1/maps/m1?feature=f-neighbour')
    fireEvent.change(await screen.findByLabelText('feature label'), { target: { value: 'The Vale' } })
    fireEvent.click(screen.getByRole('button', { name: 'Line (L)' }))
    expect(screen.queryByLabelText('feature label')).not.toBeInTheDocument()
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].url).toContain('/features/f-neighbour')
    expect(posted[0].body).toEqual({ label: 'The Vale' })
  })

  it('reshapes the selected region by a corner, snapping to others but not to itself', async () => {
    const other = {
      ...NEIGHBOUR,
      id: 'f-other',
      geometry: { rings: [[[0.1, 0.1], [0.3, 0.1], [0.3, 0.3]]] },
    }
    const posted = mockRoutes({ features: [other, NEIGHBOUR] })
    renderPage('/worlds/w1/maps/m1')
    await waitFor(() => expect(document.querySelector('[data-feature-id]')).not.toBeNull())
    clickAt(0.7, 0.5)
    await screen.findByLabelText('feature label')
    const canvas = screen.getByTestId('map-canvas')
    const drag = (from: [number, number], to: [number, number]) => {
      const point = ([x, y]: [number, number]) => ({
        clientX: FIT_TX + FIT_K * x * 1000, clientY: FIT_TY + FIT_K * y * 500,
      })
      fireEvent.pointerDown(canvas, point(from))
      fireEvent.pointerMove(canvas, point(to))
      fireEvent.pointerUp(canvas, point(to))
    }
    drag([0.5, 0.2], [0.305, 0.105])
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].url).toContain('/features/f-neighbour')
    expect(posted[0].body).toEqual({
      geometry: { rings: [[[0.3, 0.1], [0.9, 0.2], [0.9, 0.8], [0.5, 0.8]]] },
    })
  })

  it('snaps a vertex onto the neighbour it lands near, borrowing the exact coordinate', async () => {
    const posted = mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    await waitFor(() => expect(document.querySelector('[data-feature-id]')).not.toBeNull())
    fireEvent.keyDown(window, { key: 'r' })
    clickAt(0.1, 0.5, { altKey: true }) // far from anything, unsnapped
    clickAt(0.505, 0.205) // ~4 screen px off the neighbour's top-left corner
    clickAt(0.1, 0.2, { altKey: true })
    fireEvent.keyDown(window, { key: 'Enter' })
    await waitFor(() => expect(posted).toHaveLength(1))
    const ring = (posted[0].body as { geometry: { rings: number[][][] } }).geometry.rings[0]
    // the snapped vertex is the neighbour's, exactly — that is what makes the
    // shared border watertight rather than merely close
    expect(ring).toContainEqual([0.5, 0.2])
  })

  it('Alt suppresses snapping, so a vertex lands where the pointer was', async () => {
    const posted = mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    await waitFor(() => expect(document.querySelector('[data-feature-id]')).not.toBeNull())
    fireEvent.keyDown(window, { key: 'r' })
    clickAt(0.1, 0.5, { altKey: true })
    clickAt(0.505, 0.205, { altKey: true }) // the SAME point that snapped above
    clickAt(0.1, 0.2, { altKey: true })
    fireEvent.keyDown(window, { key: 'Enter' })
    await waitFor(() => expect(posted).toHaveLength(1))
    const ring = (posted[0].body as { geometry: { rings: number[][][] } }).geometry.rings[0]
    expect(ring).not.toContainEqual([0.5, 0.2])
    expect(ring[1][0]).toBeCloseTo(0.505, 5)
    expect(ring[1][1]).toBeCloseTo(0.205, 5)
  })

  it('borrows the whole run when two vertices land on the same neighbouring border', async () => {
    const posted = mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    await waitFor(() => expect(document.querySelector('[data-feature-id]')).not.toBeNull())
    fireEvent.keyDown(window, { key: 'r' })
    clickAt(0.1, 0.2, { altKey: true })
    clickAt(0.505, 0.205) // snaps to the neighbour's (0.5, 0.2)
    clickAt(0.505, 0.805) // snaps to the neighbour's (0.5, 0.8) — same ring
    fireEvent.keyDown(window, { key: 'Enter' })
    await waitFor(() => expect(posted).toHaveLength(1))
    const ring = (posted[0].body as { geometry: { rings: number[][][] } }).geometry.rings[0]
    expect(ring).toContainEqual([0.5, 0.2])
    expect(ring).toContainEqual([0.5, 0.8])
    // both endpoints are the neighbour's own vertices, so the two borders share
    // them identically and leave no hairline gap
  })

  it('places a pin in one click with the pin tool', async () => {
    const posted = mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    fireEvent.keyDown(window, { key: 'p' })
    clickAt(0.4, 0.6)
    await waitFor(() => expect(posted).toHaveLength(1))
    const body = posted[0].body as { kind: string; geometry: { x: number }; label: string }
    expect(body.kind).toBe('pin')
    expect(typeof body.geometry.x).toBe('number')
    expect(body.label).toBe('New pin') // an anchor, so the CHECK is satisfied
  })

  it('hides a group’s features locally without a request', async () => {
    mockRoutes()
    renderPage()
    await waitFor(() => expect(document.querySelector('[data-feature-id]')).not.toBeNull())
    const calls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: /hide Political/i }))
    await waitFor(() => expect(document.querySelector('[data-feature-id]')).toBeNull())
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls)
  })

  it('opens the inspector in the sidebar for the selected feature', async () => {
    mockRoutes()
    renderPage()
    await waitFor(() => expect(document.querySelector('[data-feature-id]')).not.toBeNull())
    clickAt(0.7, 0.5) // inside the neighbour region
    expect(await screen.findByLabelText(/feature label/i)).toHaveValue('Valdric')
    expect(screen.getByLabelText(/region fill/i)).toBeInTheDocument()
  })

  it('honours ?feature= and still honours ?pin=', async () => {
    mockRoutes()
    renderPage('/worlds/w1/maps/m1?feature=f-neighbour')
    expect(await screen.findByLabelText(/feature label/i)).toHaveValue('Valdric')
    cleanup()
    mockRoutes()
    renderPage('/worlds/w1/maps/m1?pin=f-neighbour')
    expect(await screen.findByLabelText(/feature label/i)).toHaveValue('Valdric')
  })

  it('finds regions, not only pins', async () => {
    mockRoutes()
    renderPage()
    const find = await screen.findByLabelText(/find a feature/i)
    await waitFor(() => expect(document.querySelector('[data-feature-id]')).not.toBeNull())
    fireEvent.change(find, { target: { value: 'vald' } })
    expect(await screen.findByRole('button', { name: 'Valdric' })).toBeInTheDocument()
  })

  it('does not carry a half-drawn shape across a map change', async () => {
    // Regression guard on App.tsx's key={mapId} route wrapper: per-map local
    // state (previously a draft pin, now an in-progress shape) must not leak
    // into the next map — committing it there would POST m2's coordinates
    // against m1's aspect ratio.
    const fetchMock = stubAppApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <>
        <GoBack />
        <App />
      </>,
      { route: '/worlds/w1/maps/m1' },
    )

    await userEvent.click(await screen.findByRole('button', { name: 'Underdark' }))
    const linkDialog = await screen.findByRole('dialog', { name: 'Underdark' })
    fireEvent.click(within(linkDialog).getByRole('button', { name: 'Open map' }))

    // Breadcrumb only renders once the CURRENT map's data has loaded, so its
    // appearance is a reliable "we're on m2 now" signal.
    await screen.findByRole('navigation', { name: 'Map breadcrumb' })

    fireEvent.keyDown(window, { key: 'r' })
    clickAt(0.2, 0.2, { altKey: true })
    clickAt(0.4, 0.2, { altKey: true })
    expect(document.querySelectorAll('[data-draft-vertex]').length).toBeGreaterThan(0)

    await userEvent.click(screen.getByRole('button', { name: 'go back' }))

    // Frodo only exists on m1's feature list (m2 has none) — its reappearance
    // confirms we're back on m1 with m1's data loaded.
    expect(await screen.findByRole('button', { name: 'Frodo' })).toBeInTheDocument()
    expect(document.querySelector('[data-draft-vertex]')).toBeNull()
    const posts = fetchMock.mock.calls.filter(
      ([input]) =>
        input instanceof Request && input.method === 'POST' && input.url.includes('/features'),
    )
    expect(posts).toHaveLength(0)
  })

  it('abandons the shape in progress when the tool changes', async () => {
    const posted = mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    fireEvent.keyDown(window, { key: 'r' })
    clickAt(0.1, 0.1, { altKey: true })
    clickAt(0.3, 0.1, { altKey: true })
    clickAt(0.3, 0.3, { altKey: true })
    expect(document.querySelectorAll('[data-draft-vertex]')).toHaveLength(3)

    fireEvent.keyDown(window, { key: 'l' }) // switch to the path tool mid-region
    expect(document.querySelectorAll('[data-draft-vertex]')).toHaveLength(0)

    // Enter must not commit the abandoned region
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(posted).toHaveLength(0)
  })

  it('re-pressing the active tool mid-draw does not abandon the shape', async () => {
    mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    fireEvent.keyDown(window, { key: 'r' })
    clickAt(0.1, 0.1, { altKey: true })
    clickAt(0.3, 0.1, { altKey: true })
    clickAt(0.3, 0.3, { altKey: true })
    expect(document.querySelectorAll('[data-draft-vertex]')).toHaveLength(3)

    fireEvent.keyDown(window, { key: 'r' }) // same tool again, not a switch
    expect(document.querySelectorAll('[data-draft-vertex]')).toHaveLength(3)
  })

  it('does not re-render the page when the snap preview lands on the same point', async () => {
    // Nothing in this file mocks components (no vi.mock anywhere in the
    // suite), so the render counter is React's own Profiler rather than a
    // module-spied FeatureLayer: it wraps the real render tree exactly like
    // renderPage/renderWithProviders already do, and its onRender fires once
    // per commit of the profiled subtree. A setState updater that bails out
    // (returns the SAME reference as the current state) skips the commit
    // entirely — that bailout is exactly what the fix below is supposed to
    // produce, so a stable call count is direct evidence of it.
    mockRoutes()
    const renderCountSpy = vi.fn()
    renderWithProviders(
      <Profiler id="map-viewer" onRender={renderCountSpy}>
        <Routes>
          <Route path="/worlds/:worldId/maps/:mapId" element={<MapViewerPage />} />
        </Routes>
      </Profiler>,
      { route: '/worlds/w1/maps/m1' },
    )
    await screen.findByTestId('map-canvas')
    await waitFor(() => expect(document.querySelector('[data-feature-id]')).not.toBeNull())
    fireEvent.keyDown(window, { key: 'r' })
    const surface = screen.getByTestId('map-canvas')

    // (0.505, 0.5) sits near the middle of the neighbour's LEFT EDGE (x=0.5
    // from y=0.2 to y=0.8), far from both its corners — an edge hit, not a
    // vertex hit, so the snapped point comes out of projectOnSegment (a
    // freshly allocated array every call) rather than the neighbour's own
    // stable vertex array.
    const move = () =>
      fireEvent.pointerMove(surface, {
        clientX: FIT_TX + FIT_K * 0.505 * 1000,
        clientY: FIT_TY + FIT_K * 0.5 * 500,
      })
    // Two priming moves, not one: the FIRST move is a genuine transition
    // (snapPreview null -> the hit) and always re-renders, fix or no fix.
    // React's own state-bailout fast path only engages once the fiber is
    // fully idle, so the move immediately after that real change still
    // commits once more before the fast path kicks in — an unrelated
    // one-time cost, not the bug under test. Capturing the baseline only
    // once both have settled isolates the two moves that follow, which are
    // the ones that actually exercise the fix.
    move()
    move()
    const before = renderCountSpy.mock.calls.length
    move()
    move()
    expect(renderCountSpy.mock.calls.length).toBe(before)
  })

  it('ignores Escape/Backspace/Enter for the draw session while a dialog owns the keyboard', async () => {
    const posted = mockRoutes()
    renderPage()
    await screen.findByTestId('map-canvas')
    fireEvent.keyDown(window, { key: 'r' })
    clickAt(0.1, 0.1, { altKey: true })
    clickAt(0.3, 0.1, { altKey: true })
    clickAt(0.3, 0.3, { altKey: true })
    expect(document.querySelectorAll('[data-draft-vertex]')).toHaveLength(3)

    // Simulate the delete ConfirmDialog (or any Base UI portal) owning focus:
    // a role="dialog" div appended straight to body, like Base UI portals its
    // own overlays, with a focused control inside it.
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const inner = document.createElement('button')
    dialog.appendChild(inner)
    document.body.appendChild(dialog)
    inner.focus()

    fireEvent.keyDown(inner, { key: 'Escape' })
    expect(document.querySelectorAll('[data-draft-vertex]')).toHaveLength(3) // not abandoned

    fireEvent.keyDown(inner, { key: 'Backspace' })
    expect(document.querySelectorAll('[data-draft-vertex]')).toHaveLength(3) // not dropped

    fireEvent.keyDown(inner, { key: 'Enter' })
    expect(posted).toHaveLength(0) // not committed

    // the real handler still works from the canvas once the dialog is gone
    fireEvent.keyDown(window, { key: 'Enter' })
    await waitFor(() => expect(posted).toHaveLength(1))
  })
})

describe('MapViewerPage dates', () => {
  const CALENDAR = {
    id: 'c1', name: 'Reckoning', description: '', is_active: true, anchor_day_offset: 0,
    epoch_weekday: 0, weekdays: [], leap_rules: [],
    eras: [
      { id: 'be', position: 0, name: 'Before', abbreviation: 'BE', year_count: null, counts_backward: true },
      { id: 'ce', position: 1, name: 'Common', abbreviation: 'CE', year_count: null, counts_backward: false },
    ],
    months: [{ id: 'mo1', position: 0, name: 'First', day_count: 31, is_intercalary: false }],
  }
  const box = (left: number) => ({
    rings: [[[left, 0.2], [left + 0.2, 0.2], [left + 0.2, 0.8], [left, 0.8]]],
  })
  const OLD = {
    ...NEIGHBOUR, id: 'old', label: 'Valdric', geometry: box(0.1),
    start_era_id: 'ce', start_year: 200, end_era_id: 'ce', end_year: 300,
  }
  const NEW = {
    ...NEIGHBOUR, id: 'new', label: 'Valdric', geometry: box(0.5),
    start_era_id: 'ce', start_year: 301,
  }

  function mockDated(role: string, features: unknown[] = [OLD, NEW, LINK_PIN]) {
    const posted = mockRoutes({ features, role })
    const routes = fetch
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Request) => {
        if (input.url.endsWith('/calendars')) return jsonResponse([CALENDAR])
        if (input.url.includes('/maps/m2/features'))
          return jsonResponse([{ ...OLD, id: 'inner-old' }, { ...NEW, id: 'inner-new' }])
        if (input.url.includes('/maps/m2')) return jsonResponse(UNDERDARK_MAP)
        return routes(input)
      }),
    )
    return posted
  }
  const onMap = () =>
    [...document.querySelectorAll('[data-feature-id]')].map((el) => el.getAttribute('data-feature-id'))

  it('shows an editor everything, until they pick a year', async () => {
    mockDated('owner')
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Show one year' }))
    expect(screen.getByText('CE 301')).toBeInTheDocument()
    expect(onMap()).toEqual(['new'])
    fireEvent.click(screen.getByRole('button', { name: 'Previous change' }))
    expect(screen.getByText('CE 200')).toBeInTheDocument()
    expect(onMap()).toEqual(['old'])
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(onMap()).toEqual(['old', 'new'])
  })

  it('shows a viewer the latest year', async () => {
    mockDated('viewer')
    renderPage()
    expect(await screen.findByText('CE 301')).toBeInTheDocument()
    expect(onMap()).toEqual(['new'])
  })

  it('opens on a year that has the linked feature', async () => {
    mockDated('viewer')
    renderPage('/worlds/w1/maps/m1?feature=old')
    expect(await screen.findByText('CE 300')).toBeInTheDocument()
    expect(onMap()).toEqual(['old'])
  })

  it('has no year bar while nothing on the map is dated', async () => {
    mockDated('owner', [NEIGHBOUR])
    renderPage()
    await waitFor(() => expect(onMap()).toEqual(['f-neighbour']))
    expect(screen.queryByRole('group', { name: 'Map year' })).toBeNull()
  })

  it('tells two borders of one place apart in the search', async () => {
    mockDated('owner')
    renderPage()
    await screen.findByRole('button', { name: 'Show one year' })
    fireEvent.change(screen.getByLabelText(/find a feature/i), { target: { value: 'vald' } })
    expect(screen.getByRole('button', { name: 'Valdric, CE 200 – CE 300' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Valdric, from CE 301' })).toBeInTheDocument()
  })
})
