import { describe, expect, it, vi, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityBrowserPage from './EntityBrowserPage'

const WORLD_ID = 'w1'
const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9', is_builtin: true, sort_order: 0 },
  { id: 't-place', key: 'place', name: 'Place', icon: 'map-pin', color: '#10b981', is_builtin: true, sort_order: 1 },
  { id: 't-character', key: 'character', name: 'Character', icon: 'user', color: '#f59e0b', is_builtin: true, sort_order: 2 },
]
const ENTITY = (
  name: string,
  typeId: string,
  extra: { portrait_media_id?: string | null; updated_at?: string } = {},
) => ({
  id: crypto.randomUUID(), entity_type_id: typeId, name,
  slug: name.toLowerCase(), summary: '', body: '', dev_notes: '', tags: [],
  created_at: '2026-07-10T12:00:00Z', updated_at: '2026-07-10T12:00:00Z',
  portrait_media_id: null,
  ...extra,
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
    if (url.includes('/tags'))
      return Promise.resolve(jsonResponse({ items: [], total: 0, limit: 50, offset: 0 }))
    if (url.includes('/search')) return Promise.resolve(jsonResponse([]))
    return Promise.resolve(
      jsonResponse({ items: entities, total: entities.length, limit: 50, offset: 0 }),
    )
  })
}

/** Respects offset/limit/sort so pagination and sort-switching tests see
 * real slices instead of always the full list back. */
function stubPagedApi(allEntities: ReturnType<typeof ENTITY>[]) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (url.endsWith('/api/worlds/w1'))
      return jsonResponse({
        id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
        role: 'owner', created_at: '2026-07-12T12:00:00Z',
        updated_at: '2026-07-12T12:00:00Z',
      })
    if (url.includes('/entities/types')) return jsonResponse(TYPES)
    if (url.includes('/tags')) return jsonResponse({ items: [], total: 0, limit: 50, offset: 0 })
    if (url.includes('/search')) return jsonResponse([])
    if (req?.method === 'POST' && url.includes('/batch')) return jsonResponse({ updated: 2, skipped: 0 })
    const parsed = new URL(url)
    const offset = Number(parsed.searchParams.get('offset') ?? '0')
    const limit = Number(parsed.searchParams.get('limit') ?? '50')
    const sort = parsed.searchParams.get('sort') ?? 'name'
    const sorted = [...allEntities].sort((a, b) =>
      sort === 'updated'
        ? b.updated_at.localeCompare(a.updated_at)
        : a.name.localeCompare(b.name),
    )
    return jsonResponse({
      items: sorted.slice(offset, offset + limit),
      total: allEntities.length,
      limit,
      offset,
    })
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

// Drives real browser back navigation within the in-memory history stack, and
// exposes the resulting location so tests can assert on the URL a stale
// debounce commit would otherwise clobber.
function BackButton() {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => navigate(-1)}>
      go back
    </button>
  )
}
function LocationDebug() {
  const location = useLocation()
  return <div data-testid="location-search">{location.search}</div>
}

/** Routed render so useParams().worldId actually resolves to 'w1' — the bare
 * `renderWithProviders(<EntityBrowserPage />, ...)` shortcut used by a couple
 * of pre-existing tests below leaves worldId undefined, which is harmless for
 * those (they don't depend on canEdit/checkboxes), but the new pagination/
 * selection tests below DO need a real world id for the owner-role fetch to
 * match and checkboxes to render. */
function renderBrowser(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/entities" element={<EntityBrowserPage />} />
    </Routes>,
    { route },
  )
}

function renderWithHistory(initialEntries: string[], initialIndex: number) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries} initialIndex={initialIndex} useTransitions={false}>
        <BackButton />
        <LocationDebug />
        <Routes>
          <Route path="/worlds/:worldId/entities" element={<EntityBrowserPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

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

  it('re-syncs the search input when external navigation (back) changes the URL', async () => {
    const fetchMock = stubApi([ENTITY('Frodo', 't-person')])
    vi.stubGlobal('fetch', fetchMock)
    // A prior history entry had a committed search; the current entry does not.
    renderWithHistory(
      ['/worlds/w1/entities?q=castle', '/worlds/w1/entities?type=person'],
      1,
    )
    await screen.findByText('Frodo')
    const input = screen.getByPlaceholderText('Search this world…') as HTMLInputElement
    expect(input.value).toBe('')

    await userEvent.click(screen.getByRole('button', { name: 'go back' }))

    // The view correctly reverts to the ?q=castle entry; the input must follow.
    await waitFor(() => expect(input.value).toBe('castle'))
  })

  it('cancels a pending debounce commit when back navigation changes the URL underneath it', async () => {
    const fetchMock = stubApi([ENTITY('Frodo', 't-person')])
    vi.stubGlobal('fetch', fetchMock)
    // Previous entry has a committed search; current entry has none.
    renderWithHistory(['/worlds/w1/entities?q=castle', '/worlds/w1/entities'], 1)
    await screen.findByText('Frodo')

    vi.useFakeTimers()
    const input = screen.getByPlaceholderText('Search this world…')
    fireEvent.change(input, { target: { value: 'elf' } })

    // Press Back within the 250ms debounce window — the pending commit for
    // "elf" must not survive to overwrite the entry we just navigated to.
    fireEvent.click(screen.getByRole('button', { name: 'go back' }))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })

    expect(screen.getByTestId('location-search').textContent).toBe('?q=castle')
  })

  it('leaves the URL alone once a link was followed', async () => {
    vi.stubGlobal('fetch', stubApi([ENTITY('Frodo', 't-person')]))
    renderWithHistory(['/worlds/w1/entities'], 0)
    await screen.findByText('Frodo')
    vi.useFakeTimers()
    fireEvent.change(screen.getByPlaceholderText('Search this world…'), { target: { value: 'elf' } })
    // The browser is at the new address before this page is gone.
    window.history.pushState(null, '', '/worlds/w1/entities/new')
    await act(() => vi.advanceTimersByTimeAsync(300))
    expect(screen.getByTestId('location-search')).toBeEmptyDOMElement()
  })

  it('type filter chips expose pressed state', async () => {
    vi.stubGlobal('fetch', stubApi([]))
    renderWithProviders(<EntityBrowserPage />, { route: `/worlds/${WORLD_ID}/entities` })
    const chip = await screen.findByRole('button', { name: 'Character' })
    expect(chip).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows a card skeleton while entities load', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    renderWithProviders(<EntityBrowserPage />, { route: `/worlds/${WORLD_ID}/entities` })
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
  })

  it('renders a portrait image only for cards with a portrait_media_id', async () => {
    vi.stubGlobal(
      'fetch',
      stubApi([
        ENTITY('Frodo', 't-person', { portrait_media_id: 'm-1' }),
        ENTITY('Sam', 't-person'),
      ]),
    )
    renderBrowser('/worlds/w1/entities')

    const frodoCard = (await screen.findByRole('heading', { name: 'Frodo' })).closest('li')!
    const img = within(frodoCard).getByRole('img')
    expect(img).toHaveAttribute('src', '/api/worlds/w1/media/m-1/thumb')

    const samCard = screen.getByRole('heading', { name: 'Sam' }).closest('li')!
    expect(within(samCard).queryByRole('img')).not.toBeInTheDocument()
  })

  it('switches the sort query param and persists the choice per world across remount', async () => {
    const fetchMock = stubApi([ENTITY('Frodo', 't-person'), ENTITY('Sam', 't-person')])
    vi.stubGlobal('fetch', fetchMock)
    const { unmount } = renderBrowser('/worlds/w1/entities')
    await screen.findByText('Frodo')

    await userEvent.click(screen.getByRole('button', { name: 'Recently edited' }))
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0] instanceof Request ? c[0].url : c[0]))
      expect(urls.some((u) => u.includes('/entities?') && u.includes('sort=updated'))).toBe(true)
    })
    expect(localStorage.getItem('loreweave.sort.w1')).toBe('updated')

    unmount()
    fetchMock.mockClear()
    renderBrowser('/worlds/w1/entities')
    await screen.findByText('Frodo')
    const urlsAfterRemount = fetchMock.mock.calls.map((c) =>
      String(c[0] instanceof Request ? c[0].url : c[0]),
    )
    expect(
      urlsAfterRemount.some((u) => u.includes('/entities?') && u.includes('sort=updated')),
    ).toBe(true)
    // the persisted choice also survives the remount visually
    expect(screen.getByRole('button', { name: 'Recently edited', pressed: true })).toBeInTheDocument()
  })

  it(
    'loads more without a 200-item ceiling (5 pages of 50)',
    async () => {
      const all = Array.from({ length: 250 }, (_, i) =>
        ENTITY(`Entity ${String(i).padStart(3, '0')}`, 't-person'),
      )
      vi.stubGlobal('fetch', stubPagedApi(all))
      renderBrowser('/worlds/w1/entities')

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
    // 5 sequential real userEvent clicks + 250-node renders run comfortably
    // under 5s alone but can brush the default timeout under full-suite load.
    15000,
  )

  it('keeps batch selection working across appended pages', async () => {
    const all = Array.from({ length: 60 }, (_, i) =>
      ENTITY(`Entity ${String(i).padStart(3, '0')}`, 't-person'),
    )
    const fetchMock = stubPagedApi(all)
    vi.stubGlobal('fetch', fetchMock)
    renderBrowser('/worlds/w1/entities')

    await screen.findByRole('heading', { name: 'Entity 000' })
    await userEvent.click(screen.getByRole('checkbox', { name: 'select Entity 000' }))

    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByRole('heading', { name: 'Entity 059' })
    await userEvent.click(screen.getByRole('checkbox', { name: 'select Entity 059' }))

    expect(screen.getByText('2 selected')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText(/tags/i), 'reviewed')
    await userEvent.click(screen.getByRole('button', { name: /apply/i }))

    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'POST')
    expect(post).toBeDefined()
    expect(await post!.clone().json()).toEqual({
      operation: 'add_tags',
      entity_ids: [all[0].id, all[59].id],
      tags: ['reviewed'],
    })
  })

  it('clears batch selection when the sort changes', async () => {
    // Distinct updated_at so 'name' vs 'updated' sort are genuinely different
    // orders (stubPagedApi sorts by updated_at desc for 'updated').
    const fetchMock = stubPagedApi([
      ENTITY('Frodo', 't-person', { updated_at: '2026-07-01T00:00:00Z' }),
      ENTITY('Sam', 't-person', { updated_at: '2026-07-15T00:00:00Z' }),
    ])
    vi.stubGlobal('fetch', fetchMock)
    renderBrowser('/worlds/w1/entities')

    await screen.findByText('Frodo')
    await userEvent.click(screen.getByRole('checkbox', { name: /select Frodo/i }))
    await userEvent.click(screen.getByRole('checkbox', { name: /select Sam/i }))
    expect(screen.getByText('2 selected')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Recently edited' }))
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0] instanceof Request ? c[0].url : c[0]))
      expect(urls.some((u) => u.includes('/entities?') && u.includes('sort=updated'))).toBe(true)
    })
    // BatchBar must be gone, not lingering as "0 selected"
    expect(screen.queryByText(/selected/i)).toBeNull()
  })

  it('clears batch selection when the type filter changes', async () => {
    const fetchMock = stubPagedApi([ENTITY('Frodo', 't-person'), ENTITY('Bilbo', 't-person')])
    vi.stubGlobal('fetch', fetchMock)
    renderBrowser('/worlds/w1/entities')

    await screen.findByText('Frodo')
    await userEvent.click(screen.getByRole('checkbox', { name: /select Frodo/i }))
    await userEvent.click(screen.getByRole('checkbox', { name: /select Bilbo/i }))
    expect(screen.getByText('2 selected')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Person' }))
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0] instanceof Request ? c[0].url : c[0]))
      expect(urls.some((u) => u.includes('type=person'))).toBe(true)
    })
    // BatchBar must be gone, not lingering as "0 selected"
    expect(screen.queryByText(/selected/i)).toBeNull()
  })
})
