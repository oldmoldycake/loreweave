import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityBrowserPage from './EntityBrowserPage'

const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#6366f1', is_builtin: true, sort_order: 0 },
  { id: 't-place', key: 'place', name: 'Place', icon: 'map-pin', color: '#10b981', is_builtin: true, sort_order: 1 },
]
const ENTITY = (name: string, typeId: string) => ({
  id: crypto.randomUUID(), entity_type_id: typeId, name,
  slug: name.toLowerCase(), summary: '', body: '', dev_notes: '', tags: [],
  created_at: '2026-07-10T12:00:00Z', updated_at: '2026-07-10T12:00:00Z',
})

function stubApi(entities: unknown[]) {
  return vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('/api/worlds/w1'))
      return Promise.resolve(
        jsonResponse({
          id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
          role: 'owner', created_at: '2026-07-12T12:00:00Z',
          updated_at: '2026-07-12T12:00:00Z',
        }),
      )
    if (url.includes('/entities/types')) return Promise.resolve(jsonResponse(TYPES))
    if (url.includes('/tags')) return Promise.resolve(jsonResponse([]))
    if (url.includes('/search')) return Promise.resolve(jsonResponse([]))
    return Promise.resolve(
      jsonResponse({ items: entities, total: entities.length, limit: 50, offset: 0 }),
    )
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('EntityBrowserPage', () => {
  it('lists entities and shows type filter chips', async () => {
    vi.stubGlobal('fetch', stubApi([ENTITY('Frodo', 't-person'), ENTITY('The Shire', 't-place')]))
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities" element={<EntityBrowserPage />} />
      </Routes>,
      { route: '/worlds/w1/entities' },
    )
    expect(await screen.findByText('Frodo')).toBeInTheDocument()
    expect(screen.getByText('The Shire')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Person' })).toBeInTheDocument()
  })

  it('requests type-filtered list when a chip is clicked', async () => {
    const fetchMock = stubApi([ENTITY('Frodo', 't-person')])
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities" element={<EntityBrowserPage />} />
      </Routes>,
      { route: '/worlds/w1/entities' },
    )
    await screen.findByText('Frodo')
    await userEvent.click(screen.getByRole('button', { name: 'Person' }))
    const urls = fetchMock.mock.calls.map((c) => String(c[0] instanceof Request ? c[0].url : c[0]))
    expect(urls.some((u) => u.includes('type=person'))).toBe(true)
  })

  it('shows empty state', async () => {
    vi.stubGlobal('fetch', stubApi([]))
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities" element={<EntityBrowserPage />} />
      </Routes>,
      { route: '/worlds/w1/entities' },
    )
    expect(await screen.findByText(/no entities yet/i)).toBeInTheDocument()
  })

  it('reads filters from the URL', async () => {
    const fetchMock = stubApi([ENTITY('Frodo', 't-person')])
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities" element={<EntityBrowserPage />} />
      </Routes>,
      { route: '/worlds/w1/entities?type=person' },
    )
    await screen.findByText('Frodo')
    const urls = fetchMock.mock.calls.map((c) => String(c[0] instanceof Request ? c[0].url : c[0]))
    expect(urls.some((u) => u.includes('/entities?') && u.includes('type=person'))).toBe(true)
  })

  it('debounces search input before querying', async () => {
    const fetchMock = stubApi([ENTITY('Frodo', 't-person')])
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities" element={<EntityBrowserPage />} />
      </Routes>,
      { route: '/worlds/w1/entities' },
    )
    await screen.findByText('Frodo')
    await userEvent.type(screen.getByPlaceholderText('Search this world…'), 'sund')
    // immediately after typing, no search request has fired yet (debounced)
    const before = fetchMock.mock.calls
      .map((c) => String(c[0] instanceof Request ? c[0].url : c[0]))
      .filter((u) => u.includes('/search'))
    expect(before).toHaveLength(0)
    // after the 250ms window the query lands and the URL carries ?q=
    await waitFor(() => {
      const after = fetchMock.mock.calls
        .map((c) => String(c[0] instanceof Request ? c[0].url : c[0]))
        .filter((u) => u.includes('/search') && u.includes('q=sund'))
      expect(after.length).toBeGreaterThan(0)
    })
  })
})
