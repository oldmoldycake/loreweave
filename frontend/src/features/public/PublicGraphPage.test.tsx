import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse } from '../../test/helpers'
import type { PublicWorldOut } from '../../api/generated/types.gen'
import { ToastProvider } from '../../components/ui'
import { PublicWorldContext } from './publicWorld'
import PublicGraphPage from './PublicGraphPage'

const WORLD: PublicWorldOut = {
  name: 'Aria',
  slug: 'aria',
  description: '',
  mood: 'ember',
  entity_count: 2,
  types: [{ id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9' }],
  tags: [],
  calendar: null,
  cover_version: null,
}

const NODE = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `n-${id}`,
  slug: `slug-${id}`,
  entity_type_id: 't-person',
  has_more: false,
  summary: '',
  degree: 1,
  portrait_media_id: null,
  portrait_thumb_ready: false,
  ...over,
})

function stubApi(overview: unknown = { truncated: false, nodes: [NODE('a'), NODE('b')], edges: [] }) {
  return vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/graph/overview')) return Promise.resolve(jsonResponse(overview))
    return Promise.resolve(jsonResponse([]))
  })
}

function renderPage(route = '/p/aria/graph') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <PublicWorldContext.Provider value={WORLD}>
            <Routes>
              <Route path="/p/:worldSlug/graph" element={<PublicGraphPage />} />
            </Routes>
          </PublicWorldContext.Provider>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('PublicGraphPage', () => {
  it('renders the canvas from mocked overview data', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByRole('button', { name: 'n-a' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'n-b' })).toBeInTheDocument()
  })

  it('inspector "Open entity" link routes into the public entity page by slug', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'n-a' }))
    const link = await screen.findByRole('link', { name: 'Open entity' })
    expect(link.getAttribute('href')).toMatch(/^\/p\//)
    expect(link).toHaveAttribute('href', '/p/aria/e/slug-a')
  })

  it('renders no edit, delete, duplicate, or upload affordances anywhere', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'n-a' }))
    await screen.findByRole('link', { name: 'Open entity' })
    expect(
      screen.queryByRole('button', { name: /edit|delete|duplicate|upload/i }),
    ).not.toBeInTheDocument()
  })
})
