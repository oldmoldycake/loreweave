import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { render, screen } from '@testing-library/react'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { publicGetEntityOptions, publicGetWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import PublicEntityPage from './PublicEntityPage'
import PublicLayout from './PublicLayout'

const WORLD = {
  name: 'Emberfall',
  slug: 'emberfall',
  description: 'A world of fire and ash.',
  entity_count: 3,
  types: [],
  tags: [],
  calendar: null,
}

afterEach(() => vi.unstubAllGlobals())

// URL-aware so the layout's PublicLayout-mounted MemberBanner's own
// `/api/worlds` fetch (member-of-this-world check) doesn't get handed the
// public-world body — an empty list is a harmless "not a member" result
// none of these tests assert on.
function stubApi() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/api/worlds')) return jsonResponse([])
    return jsonResponse(WORLD)
  })
}

function renderLayout(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/p/:worldSlug" element={<PublicLayout />}>
        <Route index element={<div>entities stub</div>} />
      </Route>
    </Routes>,
    { route },
  )
}

describe('PublicLayout', () => {
  it('renders the world name, three tabs, and the footer, with no log-out control', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderLayout('/p/emberfall')

    expect(await screen.findByText('Emberfall')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Entities' })).toHaveAttribute(
      'href',
      '/p/emberfall',
    )
    expect(screen.getByRole('link', { name: 'Graph' })).toHaveAttribute(
      'href',
      '/p/emberfall/graph',
    )
    expect(screen.getByRole('link', { name: 'Timeline' })).toHaveAttribute(
      'href',
      '/p/emberfall/timeline',
    )
    const footerLink = screen.getByRole('link', { name: 'Powered by Loreweave' })
    expect(footerLink).toHaveAttribute('href', 'https://github.com/OldMoldyCake/loreweave')
    expect(footerLink).toHaveAttribute('target', '_blank')
    expect(footerLink).toHaveAttribute('rel', 'noreferrer')
    expect(screen.queryByText('Log out')).not.toBeInTheDocument()
  })

  it('sets the document title and meta description from the world', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderLayout('/p/emberfall')

    await screen.findByText('Emberfall')
    expect(document.title).toBe('Emberfall · Loreweave')
    expect(document.querySelector('meta[name="description"]')).toHaveAttribute(
      'content',
      'A world of fire and ash.',
    )
  })

  it('restores a pre-existing document title and meta description on unmount', async () => {
    document.title = 'Loreweave'
    document.querySelector('meta[name="description"]')?.remove()
    const priorMeta = document.createElement('meta')
    priorMeta.setAttribute('name', 'description')
    priorMeta.setAttribute('content', 'prior description')
    document.head.appendChild(priorMeta)

    vi.stubGlobal('fetch', stubApi())
    const view = renderLayout('/p/emberfall')
    await screen.findByText('Emberfall')
    expect(document.title).toBe('Emberfall · Loreweave')

    view.unmount()

    expect(document.title).toBe('Loreweave')
    expect(document.querySelector('meta[name="description"]')).toHaveAttribute(
      'content',
      'prior description',
    )
    priorMeta.remove()
  })

  it('removes a meta description it created itself on unmount (none existed before)', async () => {
    document.title = 'Loreweave'
    document.querySelector('meta[name="description"]')?.remove()

    vi.stubGlobal('fetch', stubApi())
    const view = renderLayout('/p/emberfall')
    await screen.findByText('Emberfall')
    expect(document.querySelector('meta[name="description"]')).not.toBeNull()

    view.unmount()

    expect(document.querySelector('meta[name="description"]')).toBeNull()
    expect(document.title).toBe('Loreweave')
  })

  it('renders NotFoundPage when the world does not exist or is not published', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'Not found' }, 404)),
    )
    renderLayout('/p/nope')

    expect(
      await screen.findByRole('heading', {
        name: "This page doesn't exist — or you don't have access.",
      }),
    ).toBeInTheDocument()
  })
})

describe('PublicLayout + PublicEntityPage integration', () => {
  const FRODO = {
    id: 'e-frodo',
    slug: 'frodo',
    name: 'Frodo',
    summary: 'A hobbit far from home.',
    body: '',
    entity_type_id: 't-person',
    tags: [],
    start_era_id: null,
    start_year: null,
    start_month: null,
    start_day: null,
    end_era_id: null,
    end_year: null,
    end_month: null,
    end_day: null,
    custom_fields: [],
    relationships: [],
    backlinks: [],
    links: [],
    media: [],
  }

  // Regression test for a mount-order bug: PublicLayout and PublicEntityPage
  // each used to run their OWN effect against document.title/the meta tag.
  // React fires a child's effect before its parent's, so whenever both
  // mount in the SAME commit with data already available — e.g. ordinary
  // browser back/forward navigation with a warm TanStack Query cache, no
  // loading state in between — PublicLayout's effect, running second,
  // always clobbered the more specific entity title/description with its
  // own world-level ones. Fixed by funneling both through PublicLayout's
  // single effect (see publicHead.ts); this test seeds BOTH queries into
  // the cache up front (via queryClient.setQueryData, matching what a warm
  // cache looks like) and mounts the pair fresh, in one shot, with a
  // fetch mock that fails the test if a network request is even attempted
  // — reproducing the exact precondition for the race.
  it('shows the entity title/description, not the world\'s, when both mount together with a warm cache', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    queryClient.setQueryData(
      publicGetWorldOptions({ path: { world_slug: 'emberfall' } }).queryKey,
      WORLD,
    )
    queryClient.setQueryData(
      publicGetEntityOptions({ path: { world_slug: 'emberfall', entity_slug: 'frodo' } }).queryKey,
      FRODO,
    )
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input)
        // MemberBanner's incidental membership check is unrelated to this
        // race and fine to no-op; anything else means the "warm cache, no
        // network needed" precondition wasn't actually met.
        if (url.includes('/api/worlds')) return Promise.resolve(jsonResponse([]))
        throw new Error(`unexpected fetch in a warm-cache test: ${url}`)
      }),
    )

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/p/emberfall/e/frodo']}>
          <Routes>
            <Route path="/p/:worldSlug" element={<PublicLayout />}>
              <Route path="e/:entitySlug" element={<PublicEntityPage />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await screen.findByText('A hobbit far from home.')

    expect(document.title).toBe('Frodo · Emberfall · Loreweave')
    expect(document.querySelector('meta[name="description"]')).toHaveAttribute(
      'content',
      'A hobbit far from home.',
    )
  })
})
