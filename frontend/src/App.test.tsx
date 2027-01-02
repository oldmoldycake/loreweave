import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import type Cloth from './features/cloth/Cloth'
import { serve } from './test/entityServer'
import { jsonResponse, renderWithProviders } from './test/helpers'

// Like the real one it keeps the cover it has when it gets another, and it's
// painted when a test says so.
let paintOnHill: () => void
vi.mock('./features/cloth/Cloth', () => ({
  default: function FakeCloth({ cover, onPainted }: Parameters<typeof Cloth>[0]) {
    const [first] = useState(cover)
    paintOnHill = () => onPainted!({ onHill: true })
    return <i data-testid="cloth" data-cover={first} />
  },
}))

const WORLD_ID = 'w1'
const WORLD = {
  id: WORLD_ID,
  name: 'Aria',
  slug: 'aria',
  description: '',
  owner_id: 'u1',
  published: false,
  role: 'owner',
  created_at: '2026-07-12T12:00:00Z',
  updated_at: '2026-07-12T12:00:00Z',
}

function stubApi({ isAdmin = false } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (url.endsWith('/api/auth/me'))
      return jsonResponse({
        id: 'u1', email: 'ana@example.com', display_name: 'Ana', is_admin: isAdmin,
      })
    if (url.endsWith('/api/worlds')) return jsonResponse([WORLD])
    if (url.endsWith(`/api/worlds/${WORLD_ID}`)) return jsonResponse(WORLD)
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('legacy /members route', () => {
  it('redirects /worlds/:worldId/members to the settings page for that same world', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderWithProviders(<App />, { route: `/worlds/${WORLD_ID}/members` })

    expect(await screen.findByRole('heading', { name: 'Aria — settings' })).toBeInTheDocument()
    // The tab bar's Settings tab reflects the landed-on route, proving the
    // worldId was carried through the redirect rather than dropped/hardcoded.
    expect(await screen.findByRole('link', { name: 'Settings' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})

it('moves the token of an old invitation link behind the #', async () => {
  const requests: string[] = []
  const answer = stubApi()
  vi.stubGlobal('fetch', async (request: Request) => {
    requests.push(new URL(request.url).pathname)
    return request.url.endsWith('/preview')
      ? jsonResponse({ world_name: 'Aria', role: 'viewer', inviter_display_name: 'Ana', email_hint: '' })
      : answer(request)
  })
  const { router } = renderWithProviders(<App />, { route: '/join/tok-1' })
  expect(await screen.findByRole('heading', { name: 'Ana invited you' })).toBeInTheDocument()
  expect(router.state.location).toMatchObject({ pathname: '/join', hash: '#tok-1' })
  expect(router.state.historyAction).toBe('REPLACE')
  expect(requests.filter((path) => path.includes('tok-1'))).toEqual([])
})

describe('header', () => {
  it.each([true, false])('links to the admin page for admins only (%s)', async (isAdmin) => {
    vi.stubGlobal('fetch', stubApi({ isAdmin }))
    renderWithProviders(<App />, { route: '/' })
    expect(await screen.findByRole('link', { name: 'Ana' })).toHaveAttribute('href', '/account')
    expect(screen.queryByRole('link', { name: 'Admin' }) !== null).toBe(isAdmin)
  })
})

it('shows its own error page when a page breaks', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('fetch', async (request: Request) =>
    jsonResponse(request.url.endsWith('/api/worlds') ? [null] : {}),
  )
  renderWithProviders(<App />)
  expect(await screen.findByRole('heading', { name: 'Something went wrong.' })).toBeInTheDocument()
  log.mockRestore()
})

describe('the home of a world', () => {
  const worlds = ['Aria', 'Beta'].map((name) => ({
    ...WORLD,
    id: name.toLowerCase(),
    name,
    mood: 'ember',
    entity_count: 28,
    cover_status: 'ready',
    cover_version: 'v1',
  }))

  function stubWorlds() {
    vi.stubGlobal('fetch', async (request: Request) => {
      const { pathname } = new URL(request.url)
      if (pathname === '/api/auth/me') return jsonResponse({ id: 'u1', display_name: 'Ana' })
      if (pathname === '/api/worlds') return jsonResponse(worlds)
      if (pathname.endsWith('/graph/overview'))
        return jsonResponse({ nodes: [], edges: [], mentions: [], truncated: false })
      if (pathname.endsWith('/entities')) return jsonResponse({ items: [], total: 0 })
      return jsonResponse(worlds.find((w) => pathname === `/api/worlds/${w.id}`) ?? [])
    })
  }

  const title = (name: string) => screen.findByRole('heading', { name, level: 1 })
  const cloth = () => screen.findByTestId('cloth')

  async function switchTo(world: string, from: string) {
    await userEvent.click(screen.getByRole('button', { name: from }))
    await userEvent.click(await screen.findByRole('menuitem', { name: world }))
  }

  it('has nothing left of the world before', async () => {
    stubWorlds()
    renderWithProviders(<App />, { route: '/worlds/beta' })
    await title('Beta')
    await cloth()
    await switchTo('Aria', 'Beta')
    const aria = await title('Aria')
    expect(await cloth()).toHaveAttribute('data-cover', '/api/worlds/aria/cover/thumb?v=v1')
    act(() => paintOnHill())
    expect(aria.parentElement).toHaveClass('text-hero')

    // Everything about Beta is known by now, so there's no skeleton between.
    await switchTo('Beta', 'Aria')
    expect((await title('Beta')).parentElement).toHaveClass('text-ink')
    expect(await cloth()).toHaveAttribute('data-cover', '/api/worlds/beta/cover/thumb?v=v1')
  })

  it('opens at the top, wherever the page before was scrolled to', async () => {
    stubWorlds()
    renderWithProviders(<App />, { route: '/worlds/aria' })
    await title('Aria')
    await userEvent.click(screen.getByRole('link', { name: 'Loreweave' }))
    const main = screen.getByRole('main')

    main.scrollTop = 667
    await userEvent.click(await screen.findByRole('link', { name: /Aria/ }))
    await title('Aria')
    expect(main.scrollTop).toBe(0)

    main.scrollTop = 667
    await switchTo('Beta', 'Aria')
    await title('Beta')
    await waitFor(() => expect(main.scrollTop).toBe(0))
  })
})

describe('the writing page', () => {
  const name = () => screen.findByRole('textbox', { name: 'Name' })

  it('has the window for itself, and stays when a new entity is saved', async () => {
    serve()
    const { router } = renderWithProviders(<App />, { route: '/worlds/w1/entities/new?name=Nan' })
    const field = await name()
    expect(field).toHaveValue('Nan')
    expect(screen.queryByRole('button', { name: 'Log out' })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'World sections' })).toBeNull()
    expect(document.documentElement).toHaveAttribute('data-mood', 'ember')

    await userEvent.click(screen.getByRole('button', { name: /^Save/ }))
    expect(await screen.findByText('Entity created')).toBeInTheDocument()
    await waitFor(() => expect(router.state.location.pathname).toBe('/worlds/w1/entities/e9/edit'))
    expect(await name()).toBe(field)
    expect(screen.queryByRole('button', { name: 'Log out' })).toBeNull()

    await act(() => router.navigate('/worlds/w1/entities/e9/history'))
    expect(await screen.findByRole('button', { name: 'Log out' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'World sections' })).toBeInTheDocument()
  })

  it('opens at the top, and stays in its place when a new entity is saved', async () => {
    serve()
    const { router } = renderWithProviders(<App />, { route: '/worlds/w1/entities/e1/history' })
    const main = await screen.findByRole('main')
    main.scrollTop = 667
    await act(() => router.navigate('/worlds/w1/entities/new?name=Nan'))
    await name()
    expect(main.scrollTop).toBe(0)

    main.scrollTop = 300
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/worlds/w1/entities/e9/edit'))
    expect(main.scrollTop).toBe(300)
  })

  describe('when the session ends', () => {
    const LOGGED_OUT = "You're logged out. Log in in another tab, then save again."
    const save = () => userEvent.click(screen.getByRole('button', { name: /^Save/ }))

    /** Writes on a new page, and saves it once the session is over. */
    async function saveTooLate() {
      const server = serve()
      const { router } = renderWithProviders(<App />, { route: '/worlds/w1/entities/new' })
      await userEvent.type(await name(), 'Nan')
      const over = { status: 401, detail: 'Not authenticated' }
      server.refuse = { 'GET /api/auth/me': over, 'POST /entities': over }
      server.asked = []
      await save()
      expect(await screen.findByRole('alert')).toHaveTextContent(LOGGED_OUT)
      await waitFor(() => expect(server.asked).toContain('GET /api/auth/me'))
      expect(await name()).toHaveValue('Nan')
      return { server, router }
    }

    it('keeps the text, which can be saved after logging in elsewhere', async () => {
      const { server, router } = await saveTooLate()
      const field = await name()
      server.refuse = {}
      const answer = server.hold('POST /entities')
      await save()
      await userEvent.type(field, 'na')
      await answer()
      await waitFor(() =>
        expect(router.state.location.pathname).toBe('/worlds/w1/entities/e9/edit'),
      )
      expect(await name()).toBe(field)
      expect(field).toHaveValue('Nanna')
      expect(screen.queryByRole('alert')).toBeNull()
      expect(server.entities.e9).toMatchObject({ name: 'Nan' })

      await save()
      await screen.findByText('Entity saved')
      await act(() => router.navigate('/worlds/w1/entities/e9/history'))
      expect(await screen.findByRole('button', { name: 'Log out' })).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/worlds/w1/entities/e9/history')
    })

    it('leads whoever leaves to the login, after asking about the text', async () => {
      const { router } = await saveTooLate()
      await userEvent.click(screen.getByRole('link', { name: 'Aria' }))
      await screen.findByRole('alertdialog', { name: 'Leave without saving?' })
      expect(router.state.location.pathname).toBe('/worlds/w1/entities/new')
      await userEvent.click(screen.getByRole('button', { name: 'Leave' }))
      expect(
        await screen.findByRole('heading', { name: 'Log in to your worlds' }),
      ).toBeInTheDocument()
    })
  })

  it('takes nothing along into another world', async () => {
    serve()
    const { router } = renderWithProviders(<App />, { route: '/worlds/w1/entities/e1/edit' })
    const field = await name()
    await act(() => router.navigate('/worlds/w2/entities/e1/edit'))
    expect(await name()).not.toBe(field)
  })
})
