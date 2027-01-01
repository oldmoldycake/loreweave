import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse } from '../../test/helpers'
import type { PublicWorldOut } from '../../api/generated/types.gen'
import { PublicWorldContext } from './publicWorld'
import PublicEntitiesPage from './PublicEntitiesPage'

const WORLD: PublicWorldOut = {
  name: 'Aria',
  slug: 'aria',
  description: 'A world of endings.',
  mood: 'ember',
  entity_count: 2,
  types: [
    { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9' },
    { id: 't-place', key: 'place', name: 'Place', icon: 'map-pin', color: '#10b981' },
  ],
  tags: [],
  calendar: null,
  cover_version: null,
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

/** Respects offset/limit so the "Load more" pagination test sees real
 * slices instead of always the full list back — twin of EntityBrowserPage
 * .test.tsx's stubPagedApi. */
function stubPagedApi(allEntities: ReturnType<typeof CARD>[]) {
  return vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/search')) return Promise.resolve(jsonResponse([]))
    const parsed = new URL(url, 'http://localhost')
    const offset = Number(parsed.searchParams.get('offset') ?? '0')
    const limit = Number(parsed.searchParams.get('limit') ?? '50')
    return Promise.resolve(
      jsonResponse({
        items: allEntities.slice(offset, offset + limit),
        total: allEntities.length,
        limit,
        offset,
      }),
    )
  })
}

function renderPage(route = '/p/aria', world: PublicWorldOut = WORLD) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <PublicWorldContext.Provider value={world}>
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
  window.history.replaceState(null, '', '/')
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

  it('opens with the cover once that is ready, and never with a placeholder', async () => {
    vi.stubGlobal('fetch', stubApi())
    const cover = () => screen.queryByRole('presentation')
    const { unmount } = renderPage('/p/aria', {
      ...WORLD,
      cover_status: 'ready',
      cover_version: 'v1',
    })
    await screen.findByText('Frodo')
    expect(cover()).toHaveAttribute('src', '/api/public/aria/cover?v=v1')
    unmount()

    for (const cover_status of [null, 'pending', 'failed']) {
      const page = renderPage('/p/aria', { ...WORLD, cover_status, cover_version: 'v1' })
      await screen.findByText('Frodo')
      expect(cover()).toBeNull()
      page.unmount()
    }
  })

  it('leaves the URL alone once a link was followed', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText('Frodo')
    vi.useFakeTimers()
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'sam' } })
    // The browser is at the new address before this page is gone.
    window.history.pushState(null, '', '/p/aria/e/frodo')
    await act(() => vi.advanceTimersByTimeAsync(300))
    const urls = fetchMock.mock.calls.map(([req]) => (req as Request).url)
    expect(urls.filter((url) => url.includes('/search'))).toEqual([])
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

  it('renders a chip for each of the world tags in the filters section', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage('/p/aria', { ...WORLD, tags: ['legends', 'ruins'] })
    await screen.findByText('Frodo')
    const filters = document.querySelector('[data-slot="filters"]')
    expect(filters).not.toBeNull()
    expect(within(filters as HTMLElement).getByRole('button', { name: '#legends' })).toBeInTheDocument()
    expect(within(filters as HTMLElement).getByRole('button', { name: '#ruins' })).toBeInTheDocument()
  })

  it('requests a tag-filtered list when a tag chip is clicked, and clears it on a second click', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage('/p/aria', { ...WORLD, tags: ['legends', 'ruins'] })
    await screen.findByText('Frodo')

    await userEvent.click(screen.getByRole('button', { name: '#legends' }))
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) =>
        String(c[0] instanceof Request ? c[0].url : c[0]),
      )
      expect(urls.some((u) => u.includes('/public/aria/entities') && u.includes('tag=legends'))).toBe(
        true,
      )
    })

    fetchMock.mockClear()
    await userEvent.click(screen.getByRole('button', { name: '#legends' }))
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) =>
        String(c[0] instanceof Request ? c[0].url : c[0]),
      )
      expect(urls.some((u) => u.includes('/public/aria/entities'))).toBe(true)
      expect(urls.every((u) => !u.includes('tag='))).toBe(true)
    })
  })

  it('combines an active tag chip with an active type chip in the same request', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage('/p/aria', { ...WORLD, tags: ['legends', 'ruins'] })
    await screen.findByText('Frodo')

    await userEvent.click(screen.getByRole('button', { name: 'Person' }))
    await userEvent.click(screen.getByRole('button', { name: '#legends' }))
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) =>
        String(c[0] instanceof Request ? c[0].url : c[0]),
      )
      expect(
        urls.some(
          (u) =>
            u.includes('/public/aria/entities') && u.includes('type=person') && u.includes('tag=legends'),
        ),
      ).toBe(true)
    })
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

  it(
    'loads more without a 200-item ceiling (5 pages of 50)',
    async () => {
      const all = Array.from({ length: 250 }, (_, i) =>
        CARD({ id: `e-${i}`, slug: `entity-${i}`, name: `Entity ${String(i).padStart(3, '0')}` }),
      )
      vi.stubGlobal('fetch', stubPagedApi(all))
      renderPage()

      await screen.findByRole('heading', { name: 'Entity 000' })
      expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(50)

      for (let page = 2; page <= 5; page++) {
        await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
        await waitFor(() =>
          expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(50 * page),
        )
      }

      expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(250)
      expect(screen.getByText('Showing 250 of 250')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
    },
    15000,
  )

  it('renders a portrait image when portrait_media_id is present', async () => {
    vi.stubGlobal('fetch', stubApi({ entities: [CARD({ portrait_media_id: 'm-1' })] }))
    renderPage()
    const img = await screen.findByRole('img', { name: /frodo portrait/i })
    expect(img).toHaveAttribute('src', expect.stringContaining('/public/aria/media/m-1/thumb'))
  })

  it('renders no portrait image when portrait_media_id is null', async () => {
    vi.stubGlobal('fetch', stubApi({ entities: [CARD({ portrait_media_id: null })] }))
    renderPage()
    await screen.findByText('Frodo')
    expect(screen.queryByRole('img', { name: /portrait/i })).not.toBeInTheDocument()
  })
})
