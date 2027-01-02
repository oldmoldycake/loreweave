import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import LoginPage from '../auth/LoginPage'
import RegisterPage from '../auth/RegisterPage'
import JoinPage from './JoinPage'
import { keepInvitation, keptInvitation } from './keptInvitation'

const PREVIEW = {
  world_name: 'Aria',
  role: 'editor',
  inviter_display_name: 'Ana',
  email_hint: 'b…@example.com',
}

/** A server that only takes guests with an invitation. `valid` are the tokens
 * it knows; `accept` is its answer to one of them. Returns what was sent. */
function stubApi({
  authed = true,
  valid = ['tok-1'],
  previewStatus = 404,
  accept = () => jsonResponse({ world_id: 'w9' }),
} = {}) {
  const requests: { path: string; body: unknown }[] = []
  vi.stubGlobal('fetch', async (req: Request) => {
    const path = req.url.replace('http://test', '')
    const text = await req.text()
    const body = text ? JSON.parse(text) : null
    requests.push({ path, body })
    if (path === '/api/auth/me')
      return authed
        ? jsonResponse({ id: 'u2', email: 'bob@example.com', display_name: 'Bob' })
        : jsonResponse({ detail: 'Not authenticated' }, 401)
    if (path === '/api/auth/config')
      return jsonResponse({
        password_auth: true, sign_up: 'invited', oidc: { enabled: true, provider_name: 'SSO' },
      })
    if (path === '/api/auth/login' || path === '/api/auth/register') {
      authed = true
      return jsonResponse({ id: 'u2', email: 'bob@example.com', display_name: 'Bob' })
    }
    if (path === '/api/invitations/accept') return accept()
    if (path === '/api/invitations/preview')
      return valid.includes(body.token)
        ? jsonResponse(PREVIEW)
        : jsonResponse({ detail: 'Invitation not found' }, previewStatus)
    return jsonResponse([])
  })
  return requests
}

afterEach(() => {
  vi.unstubAllGlobals()
  sessionStorage.clear()
})

function renderPage(route = '/join#tok-1') {
  return renderWithProviders(
    <Routes>
      <Route path="/join" element={<JoinPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/worlds/:worldId" element={<p>world page</p>} />
    </Routes>,
    { route },
  )
}

const acceptButton = () => screen.findByRole('button', { name: 'Accept invitation as Bob' })

describe('JoinPage', () => {
  it('previews the invitation and accepts when authenticated', async () => {
    const requests = stubApi()
    renderPage()
    expect(await screen.findByText(/Ana invited you/)).toBeInTheDocument()
    expect(screen.getByText(/Aria/)).toBeInTheDocument()
    expect(screen.getByText(/editor/)).toBeInTheDocument()
    expect(screen.getByText('Loreweave')).toBeInTheDocument()
    expect(keptInvitation()).toBe('tok-1')
    await userEvent.click(await acceptButton())
    expect(await screen.findByText('world page')).toBeInTheDocument()
    expect(requests).toContainEqual({
      path: '/api/invitations/accept', body: { token: 'tok-1' },
    })
    expect(keptInvitation()).toBeNull() // used
  })

  it('sends unauthenticated visitors to login/register with a return path', async () => {
    stubApi({ authed: false })
    renderPage()
    expect(await screen.findByText(/Ana invited you/)).toBeInTheDocument()
    const login = await screen.findByRole('link', { name: /log in/i })
    expect(login).toHaveAttribute('href', '/login?next=%2Fjoin')
    const register = screen.getByRole('link', { name: /create an account/i })
    expect(register).toHaveAttribute('href', '/register?next=%2Fjoin')
    // Button secondary (T0.2), not the old hand-rolled ghost + border fake.
    expect(register.className).toContain('border-hairline')
    expect(register.className).toContain('hover:border-primary/50')
    expect(
      screen.queryByRole('button', { name: /accept invitation/i }),
    ).not.toBeInTheDocument()
  })

  it.each(['log in', 'sign up', 'sign up by way of the login'])(
    'joins after they %s, without the token in any address',
    async (how) => {
      const requests = stubApi({ authed: false })
      const { router } = renderPage()
      const addresses: string[] = []
      router.subscribe(({ location }) => addresses.push(location.pathname + location.search))

      const first = how === 'sign up' ? 'Create an account' : 'Log in'
      await userEvent.click(await screen.findByRole('link', { name: first }))
      // That leaves the app and comes back to /join.
      if (how === 'log in')
        expect(await screen.findByRole('link', { name: 'Continue with SSO' })).toHaveAttribute(
          'href', '/api/auth/oidc/login?next=%2Fjoin',
        )
      if (how === 'sign up by way of the login')
        await userEvent.click(await screen.findByRole('link', { name: 'Create an account' }))
      if (how !== 'log in')
        await userEvent.type(await screen.findByLabelText('Display name'), 'Bob')
      await userEvent.type(screen.getByLabelText('Email'), 'bob@example.com')
      await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery')
      await userEvent.click(
        screen.getByRole('button', { name: how === 'log in' ? 'Log in' : 'Create account' }),
      )
      await userEvent.click(await acceptButton())
      expect(await screen.findByText('world page')).toBeInTheDocument()

      if (how !== 'log in')
        expect(requests.find((r) => r.path === '/api/auth/register')?.body).toMatchObject({
          invitation: 'tok-1',
        })
      expect(addresses).toContain('/join')
      for (const address of [...addresses, ...requests.map((r) => r.path)])
        expect(address).not.toContain('tok-1')
      expect(keptInvitation()).toBeNull()
    },
  )

  it('shows one invalid state for any bad token, and forgets it', async () => {
    stubApi({ valid: [] })
    renderPage()
    expect(
      await screen.findByText(/invalid or has expired/i),
    ).toBeInTheDocument()
    await waitFor(() => expect(keptInvitation()).toBeNull())
  })

  it('shows the same when the invitation is gone by the time they accept', async () => {
    stubApi({ accept: () => jsonResponse({ detail: 'Invitation not found' }, 404) })
    renderPage()
    await userEvent.click(await acceptButton())
    expect(await screen.findByText(/invalid or has expired/i)).toBeInTheDocument()
    await waitFor(() => expect(keptInvitation()).toBeNull())
  })

  it('keeps an invitation that someone who is a member already cannot use', async () => {
    const reason = 'You are already a member of this world'
    stubApi({ accept: () => jsonResponse({ detail: reason }, 409) })
    renderPage()
    await userEvent.click(await acceptButton())
    expect(await screen.findByText(reason)).toBeInTheDocument()
    expect(keptInvitation()).toBe('tok-1')
  })

  it('does not call an invitation invalid because the server is in trouble', async () => {
    stubApi({ valid: [], previewStatus: 502 })
    renderPage()
    expect(await screen.findByText(/couldn't be loaded/)).toBeInTheDocument()
    expect(screen.queryByText(/invalid or has expired/i)).toBeNull()
    expect(keptInvitation()).toBe('tok-1')
  })

  it('asks to open the link again when there is no token', async () => {
    const requests = stubApi()
    renderPage('/join')
    expect(
      await screen.findByRole('heading', { name: 'Open your invitation link again' }),
    ).toBeInTheDocument()
    expect(requests.filter((r) => r.path.startsWith('/api/invitations'))).toEqual([])
  })

  it('goes by the link that was opened last', async () => {
    keepInvitation('tok-old')
    const requests = stubApi({ accept: () => jsonResponse({ detail: 'Not now' }, 409) })
    const { router } = renderPage()
    await userEvent.click(await acceptButton())
    expect(await screen.findByText('Not now')).toBeInTheDocument()
    await router.navigate('/join#tok-2')
    expect(await screen.findByText(/invalid or has expired/i)).toBeInTheDocument()
    const sent = requests.filter((r) => r.path === '/api/invitations/preview')
    expect(sent.map((r) => r.body)).toEqual([{ token: 'tok-1' }, { token: 'tok-2' }])
    expect(screen.queryByText('Not now')).toBeNull()
  })
})
