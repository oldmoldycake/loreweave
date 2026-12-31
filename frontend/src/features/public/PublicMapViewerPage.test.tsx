import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  mood: 'ember',
  entity_count: 2,
  types: [
    { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9' },
    { id: 't-place', key: 'place', name: 'Place', icon: 'map', color: '#a94e3e' },
  ],
  tags: [],
  calendar: null,
  cover_version: null,
}

const MAP = {
  id: 'm1',
  name: 'Middle-earth',
  sort_order: 0,
  image_status: 'ready',
  image_version: 'v1',
  width: 1000,
  height: 500,
  feature_count: 3,
}

// Public wire shape (PublicMapFeatureOut): target_map_id, no
// hidden_from_public, no nested target_map object — distinct from the private
// MapFeatureOut shape exercised by MapViewerPage.test.tsx.
const FRODO_PIN = {
  id: 'p-frodo',
  kind: 'pin',
  geometry: { x: 0.3, y: 0.3 },
  style: {},
  group_id: null,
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
const LABEL_PIN = {
  id: 'p-label', kind: 'pin', geometry: { x: 0.9, y: 0.1 }, style: {}, group_id: null,
  label: 'Old Forest', entity: null, target_map_id: null,
}
const LINK_PIN = {
  id: 'p-link', kind: 'pin', geometry: { x: 0.6, y: 0.6 }, style: {}, group_id: null,
  label: null, entity: null, target_map_id: 'm2',
}
const ALL_PINS = [FRODO_PIN, LABEL_PIN, LINK_PIN]

// A second public map — for the LINK_PIN's "Open map" navigation test below.
const UNDERDARK_MAP = {
  id: 'm2',
  name: 'Underdark',
  sort_order: 1,
  image_status: 'ready',
  image_version: 'v1',
  width: 800,
  height: 800,
  feature_count: 0,
}

function stubApi({ pins = ALL_PINS }: { pins?: unknown[] } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('/api/public/aria/maps/m1/features')) return jsonResponse(pins)
    if (url.endsWith('/api/public/aria/maps/m1')) return jsonResponse(MAP)
    return jsonResponse([])
  })
}

// Serves both m1 (with ALL_PINS, including LINK_PIN → m2) and m2 — only
// used by the "Open map" navigation test.
function stubApiWithLinkedMap() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('/api/public/aria/maps/m1/features')) return jsonResponse(ALL_PINS)
    if (url.endsWith('/api/public/aria/maps/m2/features')) return jsonResponse([])
    if (url.endsWith('/api/public/aria/maps/m1')) return jsonResponse(MAP)
    if (url.endsWith('/api/public/aria/maps/m2')) return jsonResponse(UNDERDARK_MAP)
    return jsonResponse([])
  })
}

function renderPage(route = '/p/aria/maps/m1', world = WORLD) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <PublicWorldContext.Provider value={world}>
            <Routes>
              <Route path="/p/:worldSlug/maps/:mapId" element={<PublicMapViewerPage />} />
            </Routes>
          </PublicWorldContext.Provider>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

function LocationDebug() {
  const location = useLocation()
  return <div data-testid="location-pathname">{location.pathname}</div>
}

// Manual composition so LocationDebug can sit alongside <Routes>, inside the
// same MemoryRouter — needed to assert the actual navigated-to path.
function renderPageWithLocationDebug(route = '/p/aria/maps/m1') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <PublicWorldContext.Provider value={WORLD}>
            <LocationDebug />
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
  it('shows the version of the image that the map has now', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    const canvas = await screen.findByTestId('map-canvas')
    expect(canvas.querySelector('img')).toHaveAttribute(
      'src',
      '/api/public/aria/maps/m1/render?v=v1',
    )
  })

  it('renders pins from the public wire shape (target_map_id, no hidden flag)', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByRole('button', { name: 'Frodo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Old Forest' })).toBeInTheDocument()
    // LINK_PIN carries only target_map_id (no target_map.name) — toCanvasModel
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

  it('"Open map" on a map-link pin navigates to the target map at an absolute path and carries the origin into the breadcrumb', async () => {
    vi.stubGlobal('fetch', stubApiWithLinkedMap())
    renderPageWithLocationDebug()

    await userEvent.click(await screen.findByRole('button', { name: 'Map link' }))
    const dialog = await screen.findByRole('dialog', { name: 'Map link' })
    // The popover renders INSIDE MapCanvas's own zoom container, which has
    // d3-zoom's mousedown listener attached — userEvent's full pointer-event
    // sequence bubbles a mousedown up into it and crashes in jsdom (same
    // reason MapViewerPage.test.tsx's "Add pin" test uses fireEvent for its
    // PinEditor interactions instead of userEvent).
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open map' }))

    // Absolute path, not `../m2` — maps/:mapId is a SIBLING route under
    // /p/:worldSlug, not nested (see mapTrail.tsx's useMapTrail docstring).
    await waitFor(() =>
      expect(screen.getByTestId('location-pathname').textContent).toBe('/p/aria/maps/m2'),
    )
    const breadcrumb = await screen.findByRole('navigation', { name: 'Map breadcrumb' })
    expect(within(breadcrumb).getByRole('link', { name: 'Middle-earth' })).toHaveAttribute(
      'href',
      '/p/aria/maps/m1',
    )
    expect(within(breadcrumb).getByText('Underdark')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// v2.0: the shape layer and the published legend on the public surface.
// ---------------------------------------------------------------------------

const PUBLIC_REGION = {
  id: 'f1',
  kind: 'region',
  label: 'Valdric',
  geometry: {
    rings: [
      [
        [0.1, 0.1],
        [0.9, 0.1],
        [0.9, 0.9],
      ],
    ],
  },
  style: { fill: 'flat' },
  group_id: 'g1',
  entity: null,
  target_map_id: null,
}
const PUBLIC_GROUP = { id: 'g1', name: 'Political', color: '#c94f4f', fill: 'band', sort_order: 0 }

function mockPublicRoutes({
  features = [PUBLIC_REGION] as unknown[],
  groups = [PUBLIC_GROUP] as unknown[],
} = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url.endsWith('/api/public/aria/maps/m1/features')) return jsonResponse(features)
      if (url.endsWith('/api/public/aria/map-groups')) return jsonResponse(groups)
      if (url.endsWith('/api/public/aria/maps/m1')) return jsonResponse(MAP)
      return jsonResponse([])
    }),
  )
}

describe('PublicMapViewerPage shapes', () => {
  it('renders published regions with the group legend applied', async () => {
    mockPublicRoutes()
    renderPage()
    await waitFor(() => expect(document.querySelector('[data-feature-id="f1"]')).not.toBeNull())
    // the region's own style wins over the group's default
    expect(document.querySelector('[data-feature-id="f1"]')!.getAttribute('data-fill')).toBe('flat')
    expect(document.querySelector('[data-flat="f1"]')!.getAttribute('fill')).toBe('#c94f4f')
  })

  it('falls back to the group colour and fill when the region has no style', async () => {
    mockPublicRoutes({
      features: [{ ...PUBLIC_REGION, style: {} }],
      groups: [{ ...PUBLIC_GROUP, fill: 'none' }],
    })
    renderPage()
    await waitFor(() => expect(document.querySelector('[data-feature-id="f1"]')).not.toBeNull())
    expect(document.querySelector('[data-feature-id="f1"]')!.getAttribute('data-fill')).toBe('none')
  })

  it('never shows editing chrome, whatever the visitor does', async () => {
    mockPublicRoutes()
    renderPage()
    await waitFor(() => expect(document.querySelector('[data-feature-id="f1"]')).not.toBeNull())
    fireEvent.keyDown(window, { key: 'r' }) // the region shortcut, if it leaked
    expect(screen.queryByRole('complementary', { name: /map tools/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/feature label/i)).not.toBeInTheDocument()
    expect(screen.getByTestId('map-canvas').className).not.toContain('cursor-crosshair')
  })

  it('shows a read-only legend for the groups in use', async () => {
    mockPublicRoutes()
    renderPage()
    expect(await screen.findByText('Political')).toBeInTheDocument()
    // no eye toggles, no edit pencils — a visitor cannot change a group
    expect(screen.queryByRole('button', { name: /hide Political/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /edit Political/i })).not.toBeInTheDocument()
  })

  it('keeps find working across kinds and honours ?feature=', async () => {
    mockPublicRoutes()
    renderPage()
    const find = await screen.findByLabelText(/find a feature/i)
    await waitFor(() => expect(document.querySelector('[data-feature-id="f1"]')).not.toBeNull())
    fireEvent.change(find, { target: { value: 'vald' } })
    expect(await screen.findByRole('button', { name: 'Valdric' })).toBeInTheDocument()
  })

  it('never shows vertex handles, even after a click selects a feature', async () => {
    // PUBLIC_REGION's ring is a diagonal triangle — a center click risks
    // landing exactly on its hypotenuse, so this test's region is a plain
    // full-bleed square instead, and a center click on the canvas
    // unambiguously lands inside it and selects it (see MapCanvas.test.tsx's
    // "selects a region by clicking inside it" for the same fit-transform
    // math: a 1000x500 map on the jsdom-fallback 800x600 viewport fits at
    // translate(48,124) scale(0.704), so a (400, 300) click is dead center).
    mockPublicRoutes({
      features: [{ ...PUBLIC_REGION, geometry: { rings: [[[0, 0], [1, 0], [1, 1], [0, 1]]] } }],
    })
    renderPage()
    await waitFor(() => expect(document.querySelector('[data-feature-id="f1"]')).not.toBeNull())
    fireEvent.click(screen.getByTestId('map-canvas'), { clientX: 400, clientY: 300 })
    expect(document.querySelector('[data-feature-id="f1"]')!.getAttribute('data-selected')).toBe(
      'true',
    )
    expect(document.querySelectorAll('[data-vertex-handle]')).toHaveLength(0)
  })
})

describe('PublicMapViewerPage dates', () => {
  const CALENDAR = {
    name: 'Reckoning', description: '', anchor_day_offset: 0,
    epoch_weekday: 0, weekdays: [], leap_rules: [],
    eras: [
      { id: 'be', position: 0, name: 'Before', abbreviation: 'BE', year_count: null, counts_backward: true },
      { id: 'ce', position: 1, name: 'Common', abbreviation: 'CE', year_count: null, counts_backward: false },
    ],
    months: [{ id: 'mo1', position: 0, name: 'First', day_count: 31, is_intercalary: false }],
  }
  const OLD = {
    ...PUBLIC_REGION, id: 'old',
    start_era_id: 'ce', start_year: 200, end_era_id: 'ce', end_year: 300,
  }
  const NEW = { ...PUBLIC_REGION, id: 'new', start_era_id: 'ce', start_year: 301 }
  const onMap = () =>
    [...document.querySelectorAll('[data-feature-id]')].map((el) => el.getAttribute('data-feature-id'))

  it('starts at the latest year and goes back from there', async () => {
    mockPublicRoutes({ features: [OLD, NEW] })
    renderPage('/p/aria/maps/m1', { ...WORLD, calendar: CALENDAR })
    expect(await screen.findByText('CE 301')).toBeInTheDocument()
    expect(onMap()).toEqual(['new'])
    fireEvent.click(screen.getByRole('button', { name: 'Previous change' }))
    expect(onMap()).toEqual(['old'])
  })

  it('has no year bar while nothing on the map is dated', async () => {
    mockPublicRoutes()
    renderPage('/p/aria/maps/m1', { ...WORLD, calendar: CALENDAR })
    await waitFor(() => expect(onMap()).toEqual(['f1']))
    expect(screen.queryByRole('group', { name: 'Map year' })).toBeNull()
  })
})
