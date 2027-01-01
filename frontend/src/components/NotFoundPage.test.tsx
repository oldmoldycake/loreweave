import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import App from '../App'
import { jsonResponse, renderWithProviders } from '../test/helpers'
import NotFoundPage from './NotFoundPage'

const HEADING = "This page doesn't exist — or you don't have access."
const LOGIN_MARKER = 'Log in to your worlds'

const PUBLIC_WORLD = {
  name: 'Aria',
  slug: 'aria',
  description: 'A world of paper and ink.',
  entity_count: 0,
  types: [],
  tags: [],
  calendar: null,
}

const AUTHED_WORLD = {
  id: 'w1',
  name: 'Aria',
  slug: 'aria',
  description: '',
  owner_id: 'u1',
  created_at: '2026-07-10T12:00:00Z',
  updated_at: '2026-07-10T12:00:00Z',
}

describe('NotFoundPage', () => {
  it('renders the not-found heading and a link back to worlds', () => {
    renderWithProviders(<NotFoundPage />)
    expect(screen.getByRole('heading', { name: HEADING })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to your worlds' })).toHaveAttribute('href', '/')
  })

  it('renders a custom action link when one is passed', () => {
    renderWithProviders(<NotFoundPage action={{ label: 'Back to Aria', to: '/p/aria' }} />)
    expect(screen.getByRole('heading', { name: HEADING })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to Aria' })).toHaveAttribute('href', '/p/aria')
    expect(screen.queryByRole('link', { name: 'Back to your worlds' })).not.toBeInTheDocument()
  })

  it('shows the brand wordmark by default', () => {
    renderWithProviders(<NotFoundPage />)
    expect(screen.getByText('Loreweave')).toBeInTheDocument()
  })

  it('omits the brand wordmark when brand={false} (the AppLayout-nested call site)', () => {
    renderWithProviders(<NotFoundPage brand={false} />)
    expect(screen.queryByText('Loreweave')).not.toBeInTheDocument()
  })

  it('takes the height of the window, or with `inset` that of the layout around it', () => {
    const { container, unmount } = renderWithProviders(<NotFoundPage />)
    expect(container.firstElementChild).toHaveClass('min-h-screen')
    unmount()
    const inset = renderWithProviders(<NotFoundPage inset />).container
    expect(inset.firstElementChild).toHaveClass('min-h-full')
    expect(inset.firstElementChild).not.toHaveClass('min-h-screen')
  })
})

describe('catch-all routing (full App, fetch mocked at the fetch boundary)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('anonymous visitor on a typo\'d /p/*/bogus path gets NotFoundPage, never a login redirect', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(PUBLIC_WORLD)))
    renderWithProviders(<App />, { route: '/p/aria/bogus-tab' })

    expect(await screen.findByRole('heading', { name: HEADING })).toBeInTheDocument()
    expect(screen.queryByText(LOGIN_MARKER)).not.toBeInTheDocument()
    expect(screen.getByText('Loreweave')).toBeInTheDocument()
  })

  it('authenticated user on a typo\'d /worlds/:worldId/bogus path gets NotFoundPage inside the app chrome', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : null
        const url = String(req ? req.url : input)
        if (url.endsWith('/api/auth/me'))
          return jsonResponse({ id: 'u1', email: 'ana@example.com', display_name: 'Ana' })
        if (url.endsWith('/api/worlds')) return jsonResponse([AUTHED_WORLD])
        if (url.includes('/api/worlds/')) return jsonResponse(AUTHED_WORLD)
        return jsonResponse(null, 404)
      }),
    )
    renderWithProviders(<App />, { route: '/worlds/w1/bogus-tab' })

    expect(await screen.findByRole('heading', { name: HEADING })).toBeInTheDocument()
    // Chrome landmark: WorldTabBar only renders inside AppLayout, proving
    // this 404 stayed inside the authenticated shell instead of falling
    // through to the bare top-level catch-all.
    expect(screen.getByRole('navigation', { name: 'World sections' })).toBeInTheDocument()
    // AppLayout's header already renders the "Loreweave" wordmark — this
    // route passes brand={false} so it isn't doubled by NotFoundPage's own
    // brand block.
    expect(screen.getAllByText('Loreweave')).toHaveLength(1)
  })

  it('anonymous visitor on a total-garbage path gets NotFoundPage, never a login redirect', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'Not authenticated' }, 401)),
    )
    renderWithProviders(<App />, { route: '/total-garbage' })

    expect(await screen.findByRole('heading', { name: HEADING })).toBeInTheDocument()
    expect(screen.queryByText(LOGIN_MARKER)).not.toBeInTheDocument()
    expect(screen.getByText('Loreweave')).toBeInTheDocument()
  })
})
