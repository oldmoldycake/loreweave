import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  size_bytes: 90, width: 800, height: 800, image_status: 'ready',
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

  it('keeps the draft PinEditor open while its real controls are clicked', async () => {
    // Regression: the editor renders inside MapCanvas's click surface, so
    // clicking its own fields read as a background click and dismissed it —
    // taking the unsaved draft pin with it. Uses the real Loom Checkbox/Input
    // (not stand-ins) because the failure depended on how they render.
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByRole('button', { name: 'Frodo' })

    await userEvent.click(screen.getByRole('button', { name: 'Add pin' }))
    fireEvent.click(screen.getByTestId('map-canvas'), { clientX: 100, clientY: 100 })
    const draftDialog = await screen.findByRole('dialog', { name: 'New pin' })

    fireEvent.click(within(draftDialog).getByLabelText('pin label'))
    expect(screen.getByRole('dialog', { name: 'New pin' })).toBeInTheDocument()

    fireEvent.click(within(draftDialog).getByLabelText('find an entity'))
    expect(screen.getByRole('dialog', { name: 'New pin' })).toBeInTheDocument()

    fireEvent.click(within(draftDialog).getByRole('checkbox', { name: /hidden from public/i }))
    expect(screen.getByRole('dialog', { name: 'New pin' })).toBeInTheDocument()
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
          c[0] instanceof Request && c[0].method === 'POST' && c[0].url.endsWith('/features'),
      )
      expect(call).toBeTruthy()
    })
    const postReq = fetchMock.mock.calls
      .map((c) => c[0])
      .find((r): r is Request => r instanceof Request && r.method === 'POST' && r.url.endsWith('/features'))!
    const body = await postReq.clone().json()
    expect(body.label).toBe('Watchtower')
    expect(body.kind).toBe('pin')
    expect(typeof body.geometry.x).toBe('number')
    expect(typeof body.geometry.y).toBe('number')
    expect(body.geometry.x).toBeGreaterThanOrEqual(0)
    expect(body.geometry.x).toBeLessThanOrEqual(1)
  })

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

  it('does not carry a draft pin across a map change', async () => {
    // Placing a draft on m2 and navigating back to m1 must not leave the
    // draft (or its open editor) attached to m1 — creating it there would
    // POST m2's coordinates to m1, which normalizes them against a
    // different aspect ratio. Reproduces the verified repro from the task
    // brief: open a map-link pin on m1, "Open map" to m2, place a draft,
    // then press browser Back to m1.
    //
    // Renders the REAL App (not MapViewerPage directly, unlike every other
    // test in this file) so the test has an actual runtime dependency on
    // App.tsx's key={mapId} route wrapper — the fix under test. A render
    // that bypasses App.tsx (as a bare <MapViewerPage/> under a hand-rolled
    // <Routes> would) can't prove App.tsx's keying is what's guarding this
    // behavior; reverting key={mapId} in App.tsx would leave such a test
    // green. Same pattern App.test.tsx already uses for MembersRedirect
    // (another route-local, non-exported wrapper): render <App/> at the
    // target route and assert on the DOM.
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

    await userEvent.click(screen.getByRole('button', { name: 'Add pin' }))
    fireEvent.click(screen.getByTestId('map-canvas'), { clientX: 100, clientY: 100 })
    expect(await screen.findByRole('dialog', { name: 'New pin' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'go back' }))

    // Frodo only exists on m1's pin list (m2 has none) — its reappearance
    // confirms we're back on m1 with m1's data loaded.
    expect(await screen.findByRole('button', { name: 'Frodo' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'New pin' })).not.toBeInTheDocument()
    const pinPosts = fetchMock.mock.calls.filter(
      ([input]) =>
        input instanceof Request && input.method === 'POST' && input.url.includes('/features'),
    )
    expect(pinPosts).toHaveLength(0)
  })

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

    expect(await screen.findByText('Move failed')).toBeInTheDocument()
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
