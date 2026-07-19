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
      weight: 5,
    },
  ],
  backlinks: [OTHER_CARD({ id: 'e-bilbo', slug: 'bilbo', name: 'Bilbo' })],
  links: [
    { name: 'Sam', slug: 'sam' },
    { name: 'Ghost', slug: null },
  ],
  media: [],
}

const CASEFOLD_ENTITY = {
  ...FRODO,
  slug: 'casefold',
  // Prose spells the targets in a different case than the canonical `name`
  // the backend reports in `links` — this must still resolve/reject exactly
  // like the private matcher's case-insensitive lookup does.
  body: 'Knows [[sam]]; haunted by [[GHOST]].',
  links: [
    { name: 'Sam', slug: 'sam' },
    { name: 'Ghost', slug: null },
  ],
}

function stubApi(entity: unknown = FRODO, status = 200) {
  return vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/entities/frodo')) return Promise.resolve(jsonResponse(entity, status))
    if (url.includes('/entities/casefold'))
      return Promise.resolve(jsonResponse(CASEFOLD_ENTITY, status))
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

  it('resolves wikilinks case-insensitively against the links payload (matching the private matcher)', async () => {
    vi.stubGlobal('fetch', stubApi(CASEFOLD_ENTITY))
    renderPage('/p/aria/e/casefold')
    await screen.findByText('A hobbit far from home.')
    const article = screen.getByRole('article')

    // "[[sam]]" (lowercase prose) must still resolve against the payload's
    // canonical "Sam" — case-folded on both sides of the lookup.
    const samLink = within(article).getByRole('link', { name: 'sam' })
    expect(samLink).toHaveAttribute('href', '/p/aria/e/sam')

    // "[[GHOST]]" (uppercase prose) has a null-slug canonical entry — folding
    // must not accidentally resurrect it into a live link.
    expect(within(article).queryByRole('link', { name: 'GHOST' })).not.toBeInTheDocument()
    expect(within(article).getByText('GHOST', { exact: false })).toBeInTheDocument()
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

  it('renders the relationship weight chip demystified as "weight N"', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByText('A hobbit far from home.')
    expect(screen.getByText('weight 5')).toBeInTheDocument()
    expect(screen.queryByText('w5')).not.toBeInTheDocument()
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
