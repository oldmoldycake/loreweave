import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import RegisterPage from './RegisterPage'

const USER = {
  id: '3f9f6a2e-0000-0000-0000-000000000002',
  email: 'bea@example.com',
  display_name: 'Bea',
  is_admin: false,
  created_at: '2026-07-10T12:00:00Z',
}

afterEach(() => vi.unstubAllGlobals())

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
  renderWithProviders(
    <Routes>
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/" element={<div>HOME PAGE</div>} />
      <Route path="/join/:token" element={<div>JOIN PAGE</div>} />
      <Route path="/login" element={<div>LOGIN PAGE</div>} />
    </Routes>,
    { route },
  )
}

describe('RegisterPage', () => {
  it('registers and navigates to the next path on success', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderRegister('/register?next=%2Fjoin%2Ftok-1')

    await userEvent.type(screen.getByLabelText(/display name/i), 'Bea')
    await userEvent.type(screen.getByLabelText(/email/i), 'bea@example.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByText('JOIN PAGE')).toBeInTheDocument()
  })

  it('propagates next to the login cross-link', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderRegister('/register?next=%2Fjoin%2Ftok-1')

    const login = await screen.findByRole('link', { name: /log in/i })
    expect(login).toHaveAttribute('href', '/login?next=%2Fjoin%2Ftok-1')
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
})
