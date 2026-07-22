import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import WorldDashboardPage from './WorldDashboardPage'

const WORLD = (extra: Record<string, unknown> = {}) => ({
  id: 'w1',
  name: 'Aria',
  slug: 'aria',
  description: 'A pitch for this world',
  owner_id: 'u1',
  role: 'owner',
  published: false,
  entity_count: 0,
  hidden_entity_count: 0,
  last_entity_edit: null,
  created_at: '2026-07-10T12:00:00Z',
  updated_at: '2026-07-10T12:00:00Z',
  ...extra,
})

const ENTITY = (extra: Record<string, unknown> = {}) => ({
  id: 'e1',
  entity_type_id: 't1',
  name: 'Aldous',
  portrait_media_id: null,
  ...extra,
})

const TYPE = (extra: Record<string, unknown> = {}) => ({
  id: 't1',
  key: 'person',
  name: 'Person',
  icon: 'user',
  color: '#3e5ba9',
  is_builtin: true,
  sort_order: 0,
  ...extra,
})

// The dashboard fans out to four endpoints (world, recently-edited entities,
// entity types, maps). Route each by URL so every query gets a well-shaped
// response, the way the live client would. `/entities/types` must be checked
// before `/entities`, and `/maps` before the world fallthrough.
function stubApi({
  world = WORLD(),
  worldStatus = 200,
  entities = [] as Record<string, unknown>[],
  types = [TYPE()] as Record<string, unknown>[],
  maps = [] as Record<string, unknown>[],
}: {
  world?: Record<string, unknown>
  worldStatus?: number
  entities?: Record<string, unknown>[]
  types?: Record<string, unknown>[]
  maps?: Record<string, unknown>[]
} = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url.includes('/entities/types')) return Promise.resolve(jsonResponse(types))
      if (url.includes('/maps')) return Promise.resolve(jsonResponse(maps))
      if (url.includes('/entities'))
        return Promise.resolve(
          jsonResponse({ items: entities, total: entities.length, limit: 5, offset: 0 }),
        )
      return Promise.resolve(jsonResponse(world, worldStatus))
    }),
  )
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId" element={<WorldDashboardPage />} />
    </Routes>,
    { route: '/worlds/w1' },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('WorldDashboardPage', () => {
  it('renders the world name and description', async () => {
    stubApi()
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Aria', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('A pitch for this world')).toBeInTheDocument()
  })

  it('shows entity count and last-edited time', async () => {
    const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
    stubApi({ world: WORLD({ entity_count: 12, last_entity_edit: threeHoursAgo }) })
    renderPage()
    expect(await screen.findByText(/12 entities/i)).toBeInTheDocument()
    expect(screen.getByText(/3 hours ago/i)).toBeInTheDocument()
  })

  it('shows the entity count without an edited time when there are no entities yet', async () => {
    stubApi({ world: WORLD({ entity_count: 0, last_entity_edit: null }) })
    renderPage()
    expect(await screen.findByText(/0 entities/i)).toBeInTheDocument()
    expect(screen.queryByText(/ago/i)).not.toBeInTheDocument()
  })

  it('shows a skeleton while loading', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    renderPage()
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
  })

  it('shows a page error and a link back when the world cannot be loaded', async () => {
    stubApi({ world: { detail: 'World not found' }, worldStatus: 404 })
    renderPage()
    expect(await screen.findByText(/world not found/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /back to your worlds/i })).toBeInTheDocument()
  })

  it('renders quick-link cards for all six tabs in tab order', async () => {
    stubApi()
    renderPage()
    await screen.findByRole('heading', { name: 'Aria', level: 1 })
    // With no entities the recently-edited strip is absent, so the only links
    // on the page are the six quick-link cards — assert their order and hrefs.
    expect(screen.getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual([
      '/worlds/w1/entities',
      '/worlds/w1/timeline',
      '/worlds/w1/graph',
      '/worlds/w1/maps',
      '/worlds/w1/types',
      '/worlds/w1/settings',
    ])
  })

  it('shows the entities count and the cached maps count on their cards', async () => {
    stubApi({
      world: WORLD({ entity_count: 7 }),
      maps: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }],
    })
    renderPage()
    // Entities count comes from WorldOut, maps count from the shared list query.
    expect(await screen.findByText('7')).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
  })

  it('renders the cover hero from the original once ready, and nothing otherwise', async () => {
    stubApi({ world: WORLD({ cover_status: 'ready' }) })
    const { container } = renderPage()
    await screen.findByRole('heading', { name: 'Aria', level: 1 })
    // Hero uses the original (a cover has no display rendition), inside <header>.
    const hero = container.querySelector('header img')
    expect(hero).not.toBeNull()
    expect(hero).toHaveAttribute('src', '/api/worlds/w1/cover')
  })

  it('degrades to the plain header — no hero, no placeholder — when the cover is pending', async () => {
    stubApi({ world: WORLD({ cover_status: 'pending' }) })
    const { container } = renderPage()
    await screen.findByRole('heading', { name: 'Aria', level: 1 })
    expect(container.querySelector('header img')).toBeNull()
  })

  it('lists recently-edited entities with portraits and type badges', async () => {
    stubApi({
      world: WORLD({ entity_count: 2 }),
      entities: [
        ENTITY({ id: 'e1', name: 'Aldous', portrait_media_id: 'm1' }),
        ENTITY({ id: 'e2', name: 'Bramble', portrait_media_id: null }),
      ],
      types: [TYPE({ id: 't1', name: 'Person', color: '#3e5ba9' })],
    })
    const { container } = renderPage()
    expect(await screen.findByText('Recently edited')).toBeInTheDocument()
    const aldous = await screen.findByRole('link', { name: /Aldous/ })
    expect(aldous).toHaveAttribute('href', '/worlds/w1/entities/e1')
    expect(screen.getByRole('link', { name: /Bramble/ })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/e2',
    )
    // Type badge and the portrait thumb (decorative alt, so query the DOM).
    expect(screen.getAllByText('Person').length).toBeGreaterThan(0)
    expect(container.querySelector('img[src*="/media/m1/thumb"]')).not.toBeNull()
    expect(container.querySelectorAll('img')).toHaveLength(1)
  })
})
