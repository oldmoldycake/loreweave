import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse } from '../../test/helpers'
import type { PublicWorldOut } from '../../api/generated/types.gen'
import { PublicWorldContext } from './publicWorld'
import PublicEntitiesPage from './PublicEntitiesPage'

const WORLD: PublicWorldOut = {
  name: 'Aria',
  slug: 'aria',
  description: 'A world of endings.',
  entity_count: 2,
  types: [
    { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9' },
    { id: 't-place', key: 'place', name: 'Place', icon: 'map-pin', color: '#10b981' },
  ],
  tags: [],
  calendar: null,
}

const CARD = (overrides: Partial<Record<string, unknown>> = {}) => ({
  id: 'e-frodo',
  slug: 'frodo',
  name: 'Frodo',
  summary: 'A hobbit of the Shire.',
  entity_type_id: 't-person',
  tags: ['hobbit'],
  portrait_media_id: null,
  ...overrides,
})

function stubApi({
  entities = [CARD()],
  search,
}: {
  entities?: unknown[]
  search?: unknown[]
} = {}) {
  return vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/search')) {
      return Promise.resolve(jsonResponse(search ?? []))
    }
    if (url.includes('/entities')) {
      return Promise.resolve(
        jsonResponse({ items: entities, total: entities.length, limit: 50, offset: 0 }),
      )
    }
    return Promise.resolve(jsonResponse({}))
  })
}

function renderPage(route = '/p/aria') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <PublicWorldContext.Provider value={WORLD}>
          <Routes>
            <Route path="/p/:worldSlug" element={<PublicEntitiesPage />} />
          </Routes>
        </PublicWorldContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('PublicEntitiesPage', () => {
  it('renders entity cards with name, type badge, summary and tags', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByText('Frodo')).toBeInTheDocument()
    // "Person" also appears as the filter chip's own label — the card's
    // type badge is a second occurrence, not a unique one.
    expect(screen.getAllByText('Person').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('A hobbit of the Shire.')).toBeInTheDocument()
    expect(screen.getByText('#hobbit')).toBeInTheDocument()
  })

  it('requests a type-filtered list when a type chip is clicked', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText('Frodo')
    await userEvent.click(screen.getByRole('button', { name: 'Person' }))
    const urls = fetchMock.mock.calls.map((c) => String(c[0] instanceof Request ? c[0].url : c[0]))
    expect(urls.some((u) => u.includes('/public/aria/entities') && u.includes('type=person'))).toBe(
      true,
    )
  })

  it('has no New entity button and no batch checkboxes', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByText('Frodo')
    expect(screen.queryByRole('button', { name: /new entity/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('runs a public_search query after typing a search term', async () => {
    const fetchMock = stubApi({
      search: [
        {
          id: 'e-sam',
          name: 'Sam',
          slug: 'sam',
          entity_type_id: 't-person',
          rank: 1,
          snippet: 'Loyal «gardener».',
        },
      ],
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText('Frodo')
    await userEvent.type(screen.getByPlaceholderText(/search/i), 'sam')
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) =>
        String(c[0] instanceof Request ? c[0].url : c[0]),
      )
      expect(urls.some((u) => u.includes('/public/aria/search') && u.includes('q=sam'))).toBe(
        true,
      )
    })
    expect(await screen.findByText('Sam')).toBeInTheDocument()
  })
})
