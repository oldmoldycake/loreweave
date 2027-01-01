import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { render, screen, within } from '@testing-library/react'
import { jsonResponse } from '../../test/helpers'
import type { PublicWorldOut } from '../../api/generated/types.gen'
import { PublicHeadContext, type PublicHeadOverride } from './publicHead'
import { PublicWorldContext } from './publicWorld'
import PublicEntityPage from './PublicEntityPage'

const WORLD: PublicWorldOut = {
  name: 'Aria',
  slug: 'aria',
  description: '',
  mood: 'ember',
  entity_count: 3,
  types: [{ id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9' }],
  tags: [],
  calendar: null,
  cover_version: null,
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
  body: 'Friend of [[Sam]]; known to [[Frodo]].',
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
  relationships_truncated: false,
  backlinks: [OTHER_CARD({ id: 'e-bilbo', slug: 'bilbo', name: 'Bilbo' })],
  links: [{ name: 'Sam', slug: 'sam' }],
  media: [],
}

function stubApi(entity: unknown = FRODO, status = 200) {
  return vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/entities/frodo')) return Promise.resolve(jsonResponse(entity, status))
    return Promise.resolve(jsonResponse({}))
  })
}

function renderPage(
  route = '/p/aria/e/frodo',
  world: PublicWorldOut = WORLD,
  // PublicLayout is the sole owner of document.title/meta mutation (see
  // publicHead.ts) — PublicEntityPage's only job is to *report* its desired
  // override through this context. Isolated tests here supply a spy in
  // place of the real provider to assert on that report directly; the
  // integration test in PublicLayout.test.tsx exercises the real provider
  // end to end, including the warm-cache race this split fixed.
  onHeadOverride: (override: PublicHeadOverride) => void = () => {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <PublicWorldContext.Provider value={world}>
          <PublicHeadContext.Provider value={onHeadOverride}>
            <Routes>
              <Route path="/p/:worldSlug/e/:entitySlug" element={<PublicEntityPage />} />
            </Routes>
          </PublicHeadContext.Provider>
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

    // What isn't in `links`, such as the page's own name, is plain text.
    expect(within(article).getAllByRole('link')).toEqual([samLink])
    expect(article).toHaveTextContent('Friend of Sam; known to Frodo.')
  })

  it('tells two entities apart whose names differ only in capitals', async () => {
    const body = '[[Rose]] and [[rose|her sister]], of [[The\n shire]].'
    const links = [
      { name: 'Rose', slug: 'rose' },
      { name: 'rose', slug: 'rose-2' },
      { name: 'The shire', slug: 'the-shire' },
    ]
    vi.stubGlobal('fetch', stubApi({ ...FRODO, body, links }))
    renderPage()
    const article = await screen.findByRole('article')
    const targets = within(article)
      .getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')])
    expect(targets).toEqual([
      ['Rose', '/p/aria/e/rose'],
      ['her sister', '/p/aria/e/rose-2'],
      ['The shire', '/p/aria/e/the-shire'],
    ])
  })

  it('renders markdown fields with their links, and other fields as they are', async () => {
    const custom_fields = [
      { label: 'Oath', field_type: 'markdown', value: '- **Sworn** to [[Sam]]' },
      { label: 'Motto', field_type: 'text', value: '- **On** to [[Sam]]' },
      { label: 'Epithets', field_type: 'multi_select', value: ['brave', 'kind'] },
      { label: 'Alive', field_type: 'boolean', value: true },
    ]
    vi.stubGlobal('fetch', stubApi({ ...FRODO, custom_fields }))
    renderPage()
    const oath = (await screen.findByText('Oath')).nextElementSibling as HTMLElement
    const item = within(oath).getByRole('listitem')
    expect(item).toHaveTextContent('Sworn to Sam')
    expect(item.closest('.prose-loom')).not.toBeNull()
    expect(within(item).getByText('Sworn').tagName).toBe('STRONG')
    expect(within(item).getByRole('link', { name: 'Sam' })).toHaveAttribute(
      'href',
      '/p/aria/e/sam',
    )
    expect(screen.getByText('- **On** to [[Sam]]')).toBeInTheDocument()
    expect(screen.getByText('brave, kind')).toBeInTheDocument()
    expect(screen.getByText('Yes')).toBeInTheDocument()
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

  it.each([
    [499, false],
    [500, true],
  ])('with %i backlinks, says the list may be cut off: %s', async (count, shown) => {
    const backlinks = Array.from({ length: count }, (_, i) =>
      OTHER_CARD({ id: `e-${i}`, slug: `hobbit-${i}`, name: `Hobbit ${i}` }),
    )
    vi.stubGlobal('fetch', stubApi({ ...FRODO, backlinks }))
    renderPage()
    expect(await screen.findByText('Hobbit 0')).toBeInTheDocument()
    expect(screen.queryAllByText('Showing the first 500.')).toHaveLength(shown ? 1 : 0)
  })

  it('renders no truncation note when relationships_truncated is false', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByText('A hobbit far from home.')
    expect(screen.queryByText(/more than can be displayed/i)).not.toBeInTheDocument()
  })

  it('renders a truncation note when relationships_truncated is true', async () => {
    vi.stubGlobal('fetch', stubApi({ ...FRODO, relationships_truncated: true }))
    renderPage()
    await screen.findByText('A hobbit far from home.')
    expect(screen.getByText(/showing the first 1 relationships/i)).toBeInTheDocument()
    expect(screen.getByText(/more than can be displayed/i)).toBeInTheDocument()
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

  it('reports the entity as the head override, and clears it (reports null) on unmount', async () => {
    const onHeadOverride = vi.fn()
    vi.stubGlobal('fetch', stubApi())
    const view = renderPage('/p/aria/e/frodo', WORLD, onHeadOverride)
    await screen.findByText('A hobbit far from home.')

    expect(onHeadOverride).toHaveBeenLastCalledWith({
      title: 'Frodo · Aria · Loreweave',
      description: 'A hobbit far from home.',
    })

    view.unmount()

    // Clears its override (reports null) rather than touching document.title
    // or the meta tag itself — PublicLayout (the sole owner, see
    // publicHead.ts) is the one that reacts to this and restores the
    // world-level title. See PublicLayout.test.tsx for that end of the
    // contract, and its warm-cache-race integration test for why this split
    // exists at all.
    expect(onHeadOverride).toHaveBeenLastCalledWith(null)
  })

  it('falls back to the world description in the reported override when the entity summary is empty', async () => {
    const onHeadOverride = vi.fn()
    const worldWithDescription = { ...WORLD, description: 'A world of testing.' }
    vi.stubGlobal('fetch', stubApi({ ...FRODO, summary: '' }))
    renderPage('/p/aria/e/frodo', worldWithDescription, onHeadOverride)
    await screen.findByRole('heading', { name: 'Frodo' })

    expect(onHeadOverride).toHaveBeenLastCalledWith({
      title: 'Frodo · Aria · Loreweave',
      description: 'A world of testing.',
    })
  })
})
