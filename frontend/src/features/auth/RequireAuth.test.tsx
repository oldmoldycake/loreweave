import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, Route, Routes } from 'react-router'
import AppLayout from '../../AppLayout'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import LeaveWarning from '../writing/LeaveWarning'
import LoginPage from './LoginPage'
import RequireAuth from './RequireAuth'
import { useMe } from './useAuth'

afterEach(() => vi.unstubAllGlobals())

function Page({ name }: { name: string }) {
  const me = useMe()
  const [text, setText] = useState('')
  return (
    <>
      <h1>{name}</h1>
      <textarea aria-label="Story" value={text} onChange={(e) => setText(e.target.value)} />
      <button onClick={() => me.refetch()}>Check again</button>
      <p>{me.isError ? 'not logged in' : 'logged in'}</p>
      <Link to="/next">Next</Link>
      <LeaveWarning when={text !== ''} />
    </>
  )
}

/** What the server says about who is logged in. */
type Session = 'open' | 'ended' | 'broken' | 'unreachable'

function open(session: Session) {
  const server = { session, asked: 0, answers: Promise.resolve() }
  const seen: string[] = []
  vi.stubGlobal('fetch', async (request: Request) => {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/auth/logout') {
      server.session = 'ended'
      return new Response(null, { status: 204 })
    }
    const ana = { id: 'u1', display_name: 'Ana', is_admin: false }
    if (pathname === '/api/auth/login') {
      server.session = 'open'
      return jsonResponse(ana)
    }
    if (pathname === '/api/auth/config') return jsonResponse({ password_auth: true, sign_up: 'off' })
    if (pathname !== '/api/auth/me') return jsonResponse([])
    server.asked++
    await server.answers
    if (server.session === 'unreachable') throw new TypeError('Failed to fetch')
    if (server.session === 'broken') return jsonResponse({ detail: 'boom' }, 500)
    return server.session === 'open'
      ? jsonResponse(ana)
      : jsonResponse({ detail: 'Not authenticated' }, 401)
  })
  const { router } = renderWithProviders(
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/p/aria" element={<p>a published world</p>} />
      <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
        <Route path="/" element={<Page name="First" />} />
        <Route path="/next" element={<Page name="Second" />} />
        <Route path="/third" element={<Page name="Third" />} />
      </Route>
    </Routes>,
  )
  router.subscribe(({ location }) => seen.push(location.pathname))
  const go = (to: string, options = {}) => act(() => router.navigate(to, options))
  const back = () => act(() => router.navigate(-1))
  return { server, router, seen, go, back }
}

const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const page = (name: string) => screen.findByRole('heading', { name })
const login = () => screen.findByRole('heading', { name: 'Log in to your worlds' })
const story = () => screen.getByLabelText('Story')

/** Opens the first page, on which it then turns out that the session is over. */
async function endOnFirstPage() {
  const app = open('open')
  await page('First')
  app.server.session = 'ended'
  await press('Check again')
  await screen.findByText('not logged in')
  return app
}

describe('RequireAuth', () => {
  it('leads to the login page if nobody is logged in', async () => {
    open('ended')
    expect(await login()).toBeInTheDocument()
  })

  it('leaves the page, and what was typed in it, if a later check fails', async () => {
    const { server } = open('open')
    await page('First')
    await userEvent.type(story(), 'Once')
    server.session = 'ended'
    await press('Check again')
    expect(await screen.findByText('not logged in')).toBeInTheDocument()
    expect(story()).toHaveValue('Once')
  })

  it('leads to the login page after logging out, and keeps doing so', async () => {
    const { go } = open('open')
    await page('First')
    await press('Log out')
    expect(await login()).toBeInTheDocument()
    await go('/')
    await waitFor(() => expect(screen.queryByLabelText('Story')).toBeNull())
    expect(await login()).toBeInTheDocument()
  })

  it('leads to the login page when someone logs out of a session that has ended', async () => {
    await endOnFirstPage()
    await press('Log out')
    expect(await login()).toBeInTheDocument()
  })
})

describe('once a session has ended', () => {
  it('leads to the login page at the next address', async () => {
    const { go } = await endOnFirstPage()
    await go('/next')
    expect(await login()).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Second' })).toBeNull()
  })

  it('finds out at any address, whether its page asks or not', async () => {
    const { server, go } = open('open')
    await page('First')
    expect(server.asked).toBe(1)
    server.session = 'ended'
    await go('/next')
    // This page stays: someone may have begun to write on it already.
    expect(await screen.findByText('not logged in')).toBeInTheDocument()
    expect(await page('Second')).toBeInTheDocument()
    await go('/third')
    expect(await login()).toBeInTheDocument()
  })

  it('leads there also from the page before', async () => {
    const { go, back } = await endOnFirstPage()
    await go('/next')
    expect(await login()).toBeInTheDocument()
    await back()
    expect(await login()).toBeInTheDocument()
    expect(screen.queryByLabelText('Story')).toBeNull()
  })

  it('has no page open while it asks once more, nor for someone who goes back meanwhile', async () => {
    const { server, go, back } = await endOnFirstPage()
    let answer!: () => void
    server.answers = new Promise((resolve) => (answer = resolve))
    await go('/next')
    expect(screen.queryByRole('heading', { name: 'Second' })).toBeNull()
    await back()
    expect(screen.queryByRole('heading', { name: 'First' })).toBeNull()
    await act(async () => answer())
    expect(await login()).toBeInTheDocument()
  })

  it('asks about unsaved text first', async () => {
    const { router } = await endOnFirstPage()
    await userEvent.type(story(), 'Once')
    await userEvent.click(screen.getByRole('link', { name: 'Next' }))
    await screen.findByRole('alertdialog', { name: 'Leave without saving?' })
    await press('Cancel')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(story()).toHaveValue('Once')
    expect(router.state.location.pathname).toBe('/')

    await userEvent.click(screen.getByRole('link', { name: 'Next' }))
    await screen.findByRole('alertdialog', { name: 'Leave without saving?' })
    await press('Leave')
    expect(await login()).toBeInTheDocument()
  })

  it('leaves a page that moves to another address by itself after a save', async () => {
    const { router, go, back } = await endOnFirstPage()
    await userEvent.type(story(), 'Once')
    const field = story()
    await go('/next', { replace: true, state: { saved: true } })
    expect(await page('Second')).toBeInTheDocument()
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(story()).toBe(field)
    expect(field).toHaveValue('Once')

    // Coming back to it later is not the same.
    await userEvent.clear(field)
    await go('/third')
    await login()
    await back()
    await login()
    expect(router.state.location.pathname).toBe('/login')
  })

  it('does not lead to the login page if someone has logged in elsewhere', async () => {
    const { server, seen, go } = await endOnFirstPage()
    server.session = 'open'
    await go('/next')
    expect(await page('Second')).toBeInTheDocument()
    expect(await screen.findByText('logged in')).toBeInTheDocument()
    expect(seen).not.toContain('/login')
  })

  it('does not send anyone back who has just logged in', async () => {
    const { seen, go } = await endOnFirstPage()
    await go('/next')
    await login()
    await userEvent.type(screen.getByLabelText('Email'), 'ana@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery')
    seen.length = 0
    await press('Log in')
    expect(await page('First')).toBeInTheDocument()
    expect(await screen.findByText('logged in')).toBeInTheDocument()
    expect(new Set(seen)).toEqual(new Set(['/']))
  })

  it('does not get in the way of published pages, and still holds after them', async () => {
    const { go } = await endOnFirstPage()
    await go('/p/aria')
    expect(await screen.findByText('a published world')).toBeInTheDocument()
    await go('/next')
    expect(await login()).toBeInTheDocument()
  })
})

describe('a check that fails for another reason', () => {
  it.each(['broken', 'unreachable'] as const)('leads nowhere (%s)', async (session) => {
    const { server, seen, go } = open('open')
    await page('First')
    server.session = session
    await press('Check again')
    await screen.findByText('not logged in')
    await go('/next')
    expect(await page('Second')).toBeInTheDocument()
    await go('/third')
    expect(await page('Third')).toBeInTheDocument()
    expect(seen).not.toContain('/login')
  })

  it.each(['broken', 'unreachable'] as const)(
    'leads nowhere either after one that said the session is over (%s)',
    async (session) => {
      const { server, seen, go } = await endOnFirstPage()
      server.session = session
      await go('/next')
      expect(await page('Second')).toBeInTheDocument()
      expect(seen).not.toContain('/login')
    },
  )
})
