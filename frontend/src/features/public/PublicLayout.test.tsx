import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { publicGetEntityOptions, publicGetWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import PublicEntityPage from './PublicEntityPage'
import PublicGraphPage from './PublicGraphPage'
import PublicLayout from './PublicLayout'

const WORLD = {
  name: 'Emberfall',
  slug: 'emberfall',
  description: 'A world of fire and ash.',
  mood: 'ember' as const,
  entity_count: 3,
  types: [],
  tags: [],
  calendar: null,
  cover_version: null,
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
  it('renders the world name, four tabs, and the footer, with no log-out control', async () => {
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
    expect(screen.getByRole('link', { name: 'Maps' })).toHaveAttribute(
      'href',
      '/p/emberfall/maps',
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

  // Structural pin for the task-19 Item 11 layout bug: the root shell used
  // `min-h-screen`, which only sets a *minimum* height and doesn't establish
  // a definite height for percentage-height resolution down the tree — so
  // GraphPage's `h-full` wrapper and GraphCanvas's `<svg className="h-full
  // w-full">` collapsed to the browser's replaced-element default (300x150)
  // instead of filling the viewport. AppLayout.tsx (the private shell) uses
  // `h-screen` + `<main className="min-h-0 flex-1 overflow-y-auto">` as THE
  // scroll container; this mirrors that exact convention so it can't regress
  // silently back to `min-h-screen`.
  it('uses a fixed-height flex column with <main> as the sole scroll container (mirrors AppLayout)', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderLayout('/p/emberfall')

    await screen.findByText('Emberfall')

    const main = screen.getByRole('main')
    expect(main).toHaveClass('flex-1', 'min-h-0', 'overflow-y-auto')

    const shellRoot = main.parentElement
    expect(shellRoot).toHaveClass('flex', 'h-screen', 'flex-col')
    expect(shellRoot).not.toHaveClass('min-h-screen')
  })

  it('renders the cover hero in the header from the original once ready', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input)
        if (url.includes('/api/worlds')) return jsonResponse([])
        return jsonResponse({ ...WORLD, cover_status: 'ready', cover_version: 'v1' })
      }),
    )
    const { container } = renderLayout('/p/emberfall')

    await screen.findByText('Emberfall')
    const hero = container.querySelector('header img')
    expect(hero).not.toBeNull()
    expect(hero).toHaveAttribute('src', '/api/public/emberfall/cover?v=v1')
  })

  it('degrades to the plain title bar — no hero, no placeholder — without a ready cover', async () => {
    vi.stubGlobal('fetch', stubApi())
    const { container } = renderLayout('/p/emberfall')

    await screen.findByText('Emberfall')
    expect(container.querySelector('header img')).toBeNull()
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

  // A throttled visitor (429, e.g. a NAT'd IP sharing the public rate-limit
  // bucket) or a transient 5xx is NOT the same as a nonexistent/unpublished
  // world — telling them "this page doesn't exist" is actively misleading
  // and un-retryable. Both must land on the retryable "temporarily
  // unavailable" state instead, never the 404 heading.
  it('renders a retryable unavailable state — not NotFoundPage — on a 429', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'Too many requests' }, 429)),
    )
    renderLayout('/p/emberfall')

    expect(
      await screen.findByRole('heading', { name: 'This world is temporarily unavailable.' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Please try again in a moment.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', {
        name: "This page doesn't exist — or you don't have access.",
      }),
    ).not.toBeInTheDocument()
  })

  it('renders the same retryable unavailable state on a 500', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'Internal Server Error' }, 500)),
    )
    renderLayout('/p/emberfall')

    expect(
      await screen.findByRole('heading', { name: 'This world is temporarily unavailable.' }),
    ).toBeInTheDocument()
  })

  it('clicking Retry refetches the world query and renders it once it recovers', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ detail: 'Too many requests' }, 429))
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input)
        if (url.includes('/api/worlds')) return jsonResponse([])
        return jsonResponse(WORLD)
      })
    vi.stubGlobal('fetch', fetchMock)
    renderLayout('/p/emberfall')

    await screen.findByRole('heading', { name: 'This world is temporarily unavailable.' })

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Emberfall')).toBeInTheDocument()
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
    relationships_truncated: false,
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

describe('PublicLayout + PublicGraphPage integration', () => {
  // Regression test for a real production crash (v1.8): GraphPage's shared
  // `useGraphData` hook calls `useToast()` unconditionally (it's needed for
  // the node-expand error path, in both private and public mode) — which
  // calls Base UI's `Toast.useToastManager()`, which THROWS synchronously
  // during render if there's no `<Toast.Provider>` ancestor ("Base UI error
  // #73" in the production bundle). AppLayout mounts one for every private
  // page; PublicLayout didn't, so anonymous visitors got an uncaught crash
  // on the very first render of `/p/:worldSlug/graph` — before any graph
  // data even loaded, and with no error boundary anywhere in the app, it
  // took down the whole React root to a blank page.
  //
  // Deliberately NOT using `renderWithProviders` (test/helpers.tsx) or a
  // hand-wired wrapper with its own `<ToastProvider>` — both already existed
  // in this codebase (PublicGraphPage.test.tsx's `renderPage`, and this
  // file's own `renderLayout`) and neither caught the bug, because they
  // quietly supply the very provider that's missing in the real app. This
  // test mounts PublicGraphPage through the REAL PublicLayout component with
  // no provider added on top, so it fails exactly the way production did.
  it('renders the graph page through the real PublicLayout without a missing-Toast.Provider crash', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    // Warm the world-query cache so PublicLayout clears its `world.isPending`
    // SkeletonShell gate on the very FIRST render (same technique as the
    // warm-cache test above) — this makes the crash happen synchronously
    // inside the `render()` call below, not on a later async state update,
    // so a plain `expect(() => render(...)).not.toThrow()` around it is a
    // reliable, non-flaky assertion.
    queryClient.setQueryData(
      publicGetWorldOptions({ path: { world_slug: 'emberfall' } }).queryKey,
      WORLD,
    )
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input)
        // MemberBanner's incidental membership check.
        if (url.includes('/api/worlds')) return Promise.resolve(jsonResponse([]))
        if (url.includes('/graph/overview'))
          return Promise.resolve(jsonResponse({ truncated: false, nodes: [], edges: [] }))
        throw new Error(`unexpected fetch in this test: ${url}`)
      }),
    )

    expect(() =>
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/p/emberfall/graph']}>
            <Routes>
              <Route path="/p/:worldSlug" element={<PublicLayout />}>
                <Route path="graph" element={<PublicGraphPage />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      ),
    ).not.toThrow()

    expect(await screen.findByRole('button', { name: 'Zoom in' })).toBeInTheDocument()
  })
})
