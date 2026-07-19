import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { render, screen, within } from '@testing-library/react'
import { jsonResponse } from '../../test/helpers'
import type { PublicWorldOut } from '../../api/generated/types.gen'
import { PublicWorldContext } from './publicWorld'
import PublicEntityPage from './PublicEntityPage'

const WORLD: PublicWorldOut = {
  name: 'Aria',
  slug: 'aria',
  description: '',
  entity_count: 3,
  types: [{ id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9' }],
  tags: [],
  calendar: null,
}

const OTHER_CARD = (overrides: Partial<Record<string, unknown>> = {}) => ({
  id: 'e-sam',
  slug: 'sam',
  name: 'Sam',
  summary: '',
  entity_type_id: 't-person',
  tags: [],
  portrait_media_id: null,
  ...overrides,
})

const FRODO = {
  id: 'e-frodo',
  slug: 'frodo',
  name: 'Frodo',
  summary: 'A hobbit far from home.',
  body: 'Friend of [[Sam]]; haunted by [[Ghost]].',
  entity_type_id: 't-person',
  tags: ['hobbit'],
  start_era_id: null,
  start_year: null,
  start_month: null,
  start_day: null,
  end_era_id: null,
  end_year: null,
  end_month: null,
  end_day: null,
  custom_fields: [],
  relationships: [
    {
      label: 'friend of',
      direction: 'forward',
      other: OTHER_CARD(),
      start_era_id: null,
      start_year: null,
      start_month: null,
      start_day: null,
      end_era_id: null,
      end_year: null,
      end_month: null,
      end_day: null,
      note: '',
      weight: null,
    },
  ],
  backlinks: [OTHER_CARD({ id: 'e-bilbo', slug: 'bilbo', name: 'Bilbo' })],
  links: [
    { name: 'Sam', slug: 'sam' },
    { name: 'Ghost', slug: null },
  ],
  media: [],
}

function stubApi(entity: unknown = FRODO, status = 200) {
  return vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/entities/frodo')) return Promise.resolve(jsonResponse(entity, status))
    return Promise.resolve(jsonResponse({}))
  })
}

function renderPage(route = '/p/aria/e/frodo') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <PublicWorldContext.Provider value={WORLD}>
          <Routes>
            <Route path="/p/:worldSlug/e/:entitySlug" element={<PublicEntityPage />} />
          </Routes>
        </PublicWorldContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('PublicEntityPage', () => {
  it('renders the summary and body, with wikilinks resolved from the links payload', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByText('A hobbit far from home.')).toBeInTheDocument()

    // Scoped to the body article: "Sam" also appears as a relationship
    // link elsewhere on the page (both correctly point at the same slug).
    const article = screen.getByRole('article')
    const samLink = within(article).getByRole('link', { name: 'Sam' })
    expect(samLink).toHaveAttribute('href', '/p/aria/e/sam')

    // Ghost has a null slug (hidden/missing target) — plain text, no link.
    expect(within(article).queryByRole('link', { name: 'Ghost' })).not.toBeInTheDocument()
    expect(within(article).getByText('Ghost', { exact: false })).toBeInTheDocument()
  })

  it('renders relationships and backlinks sections', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByText('A hobbit far from home.')
    expect(screen.getByText(/relationships/i)).toBeInTheDocument()
    expect(screen.getAllByText('Sam').length).toBeGreaterThan(0)
    expect(screen.getByText(/referenced by/i)).toBeInTheDocument()
    expect(screen.getByText('Bilbo')).toBeInTheDocument()
  })

  it('renders no edit, delete, duplicate, or upload affordances anywhere', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByText('A hobbit far from home.')
    expect(
      screen.queryByRole('button', { name: /edit|delete|duplicate|upload/i }),
    ).not.toBeInTheDocument()
  })

  it('renders NotFoundPage when public_get_entity 404s', async () => {
    vi.stubGlobal('fetch', stubApi({ detail: 'Entity not found' }, 404))
    renderPage()
    expect(
      await screen.findByRole('heading', {
        name: "This page doesn't exist — or you don't have access.",
      }),
    ).toBeInTheDocument()
  })
})
