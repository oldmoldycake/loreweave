import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { getWorldQueryKey, listWorldsQueryKey } from '../../api/generated/@tanstack/react-query.gen'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { keepInvitation } from '../invitations/keptInvitation'
import RegisterPage from './RegisterPage'

const USER = {
  id: '3f9f6a2e-0000-0000-0000-000000000002',
  email: 'bea@example.com',
  display_name: 'Bea',
  is_admin: false,
  created_at: '2026-07-10T12:00:00Z',
}

afterEach(() => {
  vi.unstubAllGlobals()
  sessionStorage.clear()
})

function stubApi({ registerStatus = 200, config }: { registerStatus?: number; config?: unknown } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (url.endsWith('/api/auth/config')) return jsonResponse(config ?? { detail: 'nope' }, config ? 200 : 401)
    if (req?.method === 'POST' && url.endsWith('/api/auth/register'))
      return registerStatus === 200
        ? jsonResponse(USER)
        : jsonResponse({ detail: 'Email already registered' }, registerStatus)
    return jsonResponse({ detail: 'nope' }, 401)
  })
}

function renderRegister(route = '/register') {
  return renderWithProviders(
    <Routes>
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/" element={<div>HOME PAGE</div>} />
      <Route path="/join" element={<div>JOIN PAGE</div>} />
      <Route path="/login" element={<div>LOGIN PAGE</div>} />
    </Routes>,
    { route },
  )
}

describe('RegisterPage', () => {
  it('registers and navigates to the next path on success', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderRegister('/register?next=%2Fjoin')

    await userEvent.type(screen.getByLabelText(/display name/i), 'Bea')
    await userEvent.type(screen.getByLabelText(/email/i), 'bea@example.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByText('JOIN PAGE')).toBeInTheDocument()
  })

  it('drops what was loaded before, once someone registers', async () => {
    vi.stubGlobal('fetch', stubApi())
    const { queryClient } = renderRegister()
    const list = listWorldsQueryKey()
    const single = getWorldQueryKey({ path: { world_id: 'w1' } })
    const world = { id: 'w1', name: 'Aria' }
    queryClient.setQueryData<unknown>(list, [world])
    queryClient.setQueryData<unknown>(single, world)
    queryClient.setQueryData<unknown>(['something else'], 'from before')

    await userEvent.type(screen.getByLabelText(/display name/i), 'Bea')
    await userEvent.type(screen.getByLabelText(/email/i), 'bea@example.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByText('HOME PAGE')).toBeInTheDocument()
    expect(queryClient.getQueryData(list)).toBeUndefined()
    expect(queryClient.getQueryData(single)).toBeUndefined()
    expect(queryClient.getQueryData(['something else'])).toBeUndefined()
  })

  it('propagates next to the login cross-link', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderRegister('/register?next=%2Fjoin%2Ftok-1')

    const login = await screen.findByRole('link', { name: /log in/i })
    expect(login).toHaveAttribute('href', '/login?next=%2Fjoin')
  })

  it('hides the registration form and points to login in SSO-only mode', async () => {
    vi.stubGlobal('fetch', stubApi({ config: { password_auth: false, oidc: { enabled: true, provider_name: 'SSO' } } }))
    renderRegister()

    // This copy only renders once config has resolved to password_auth:
    // false — unlike the "Log in" link, which is also present (pointing
    // to the same href) in the default loading/password-on state, so
    // waiting on it would race the config fetch.
    await screen.findByText(/uses your identity provider/i)
    expect(screen.queryByLabelText(/display name/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /create account/i })).not.toBeInTheDocument()
  })

  it('shows the static password hint before any submission attempt', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderRegister()
    expect(await screen.findByText('At least 8 characters.')).toBeInTheDocument()
  })

  it('has noValidate on the form so the browser never shows native bubbles', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderRegister()
    const nameInput = await screen.findByLabelText(/display name/i)
    expect(nameInput.closest('form')).toHaveAttribute('novalidate')
  })

  it('renders per-field errors and focuses the first invalid field on an empty submit, firing no request', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderRegister()

    await screen.findByLabelText(/display name/i)
    await userEvent.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByText('Display name is required.')).toBeInTheDocument()
    expect(screen.getByText('Email is required.')).toBeInTheDocument()
    expect(screen.getByText('Password is required.')).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByLabelText(/display name/i))
    expect(screen.getByLabelText(/display name/i)).toHaveAttribute('aria-invalid', 'true')

    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'POST' && c[0].url.endsWith('/api/auth/register'),
      ),
    ).toBe(false)
  })

  it('flags a too-short password with the same copy as the static hint', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderRegister()

    await userEvent.type(screen.getByLabelText(/display name/i), 'Bea')
    await userEvent.type(screen.getByLabelText(/email/i), 'bea@example.com')
    await userEvent.type(screen.getByLabelText(/password/i), '123')
    await userEvent.click(screen.getByRole('button', { name: /create account/i }))

    const errors = await screen.findAllByText('At least 8 characters.')
    expect(errors.length).toBeGreaterThanOrEqual(1)
    expect(screen.getByLabelText(/password/i)).toHaveAttribute(
      'aria-describedby',
      'password-hint password-error',
    )
    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'POST' && c[0].url.endsWith('/api/auth/register'),
      ),
    ).toBe(false)
  })

  it('clears a field error once that field is edited, leaving other errors intact', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderRegister()

    await screen.findByLabelText(/display name/i)
    await userEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByText('Display name is required.')).toBeInTheDocument()
    expect(screen.getByText('Email is required.')).toBeInTheDocument()
    expect(screen.getByText('Password is required.')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText(/display name/i), 'B')

    expect(screen.queryByText('Display name is required.')).not.toBeInTheDocument()
    expect(screen.getByText('Email is required.')).toBeInTheDocument()
    expect(screen.getByText('Password is required.')).toBeInTheDocument()
  })

  it('links the password input to the static hint via aria-describedby before any submission', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderRegister()

    const password = await screen.findByLabelText(/password/i)
    expect(password).toHaveAttribute('aria-describedby', 'password-hint')
  })

  it('still surfaces a server 409 (email already registered) once client-side fields are valid', async () => {
    const fetchMock = stubApi({ registerStatus: 409 })
    vi.stubGlobal('fetch', fetchMock)
    renderRegister()

    await userEvent.type(screen.getByLabelText(/display name/i), 'Bea')
    await userEvent.type(screen.getByLabelText(/email/i), 'bea@example.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByText(/email already registered/i)).toBeInTheDocument()
  })

  it('shows the brand wordmark and app tagline above the card, with a single page-purpose h1', async () => {
    vi.stubGlobal('fetch', stubApi())
    const { container } = renderRegister()

    expect(await screen.findByText('Loreweave')).toBeInTheDocument()
    expect(screen.getByText('Weave your worlds.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading')).toHaveLength(1)
    // The stitched divider above the cross-link footer reuses the
    // EmptyState family's dashed-border accent.
    expect(container.querySelector('.border-dashed.border-hairline')).toBeInTheDocument()
  })

  const signUp = (sign_up: string) => ({
    password_auth: true, sign_up, oidc: { enabled: false, provider_name: 'SSO' },
  })

  it('turns people away without an invitation when only invited people can sign up', async () => {
    vi.stubGlobal('fetch', stubApi({ config: signUp('invited') }))
    renderRegister()
    expect(await screen.findByText(/You need an invitation/)).toBeInTheDocument()
    expect(screen.queryByLabelText(/email/i)).toBeNull()
  })

  it('turns them away as well when the join page kept no invitation', async () => {
    vi.stubGlobal('fetch', stubApi({ config: signUp('invited') }))
    renderRegister('/register?next=%2Fjoin')
    expect(await screen.findByText(/You need an invitation/)).toBeInTheDocument()
  })

  it.each(['%2Fjoin', '%2Fjoin%2Ftok-1'])('sends the invitation along (next=%s)', async (next) => {
    if (next === '%2Fjoin') keepInvitation('tok-1')
    const fetchMock = stubApi({ config: signUp('invited') })
    vi.stubGlobal('fetch', fetchMock)
    renderRegister(`/register?next=${next}`)
    await userEvent.type(screen.getByLabelText(/display name/i), 'Bea')
    await userEvent.type(screen.getByLabelText(/email/i), 'bea@example.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByText('JOIN PAGE')).toBeInTheDocument()
    const sent = fetchMock.mock.calls
      .map((c) => c[0] as Request)
      .find((r) => r.url.endsWith('/register'))
    expect(await sent?.json()).toMatchObject({ invitation: 'tok-1' })
  })

  it('says so when nobody can sign up, invited or not', async () => {
    vi.stubGlobal('fetch', stubApi({ config: signUp('off') }))
    renderRegister('/register?next=%2Fjoin%2Ftok-1')
    expect(await screen.findByText(/doesn't take new accounts/)).toBeInTheDocument()
  })
})
