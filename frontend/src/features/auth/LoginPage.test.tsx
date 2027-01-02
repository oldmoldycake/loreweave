import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { getWorldQueryKey, listWorldsQueryKey } from '../../api/generated/@tanstack/react-query.gen'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { keepInvitation, keptInvitation } from '../invitations/keptInvitation'
import LoginPage from './LoginPage'

const USER = {
  id: '3f9f6a2e-0000-0000-0000-000000000001',
  email: 'ana@example.com',
  display_name: 'Ana',
  is_admin: true,
  created_at: '2026-07-10T12:00:00Z',
}

afterEach(() => {
  vi.unstubAllGlobals()
  sessionStorage.clear()
})

function renderLogin() {
  return renderWithProviders(
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<div>HOME PAGE</div>} />
    </Routes>,
    { route: '/login' },
  )
}

describe('LoginPage', () => {
  it('logs in and navigates home on success', async () => {
    // A fresh Response per call: the page now also queries /api/auth/config
    // on mount, and a Response body can only be read once, so a single
    // shared mockResolvedValue instance would break on the second read.
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => jsonResponse(USER)),
    )
    renderLogin()

    await userEvent.type(screen.getByLabelText(/email/i), 'ana@example.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: /log in/i }))

    expect(await screen.findByText('HOME PAGE')).toBeInTheDocument()
  })

  it('drops what was loaded before, once someone logs in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => jsonResponse(USER)),
    )
    const { queryClient } = renderLogin()
    const list = listWorldsQueryKey()
    const single = getWorldQueryKey({ path: { world_id: 'w1' } })
    const world = { id: 'w1', name: 'Aria' }
    queryClient.setQueryData<unknown>(list, [world])
    queryClient.setQueryData<unknown>(single, world)
    queryClient.setQueryData<unknown>(['something else'], 'from before')

    await userEvent.type(screen.getByLabelText(/email/i), 'ana@example.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: /log in/i }))

    expect(await screen.findByText('HOME PAGE')).toBeInTheDocument()
    expect(queryClient.getQueryData(list)).toBeUndefined()
    expect(queryClient.getQueryData(single)).toBeUndefined()
    expect(queryClient.getQueryData(['something else'])).toBeUndefined()
  })

  it('shows the server error message on failed login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () =>
        jsonResponse({ detail: 'Invalid email or password' }, 401),
      ),
    )
    renderLogin()

    await userEvent.type(screen.getByLabelText(/email/i), 'ana@example.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'wrong')
    await userEvent.click(screen.getByRole('button', { name: /log in/i }))

    expect(await screen.findByText(/invalid email or password/i)).toBeInTheDocument()
    expect(screen.queryByText('HOME PAGE')).not.toBeInTheDocument()
  })

  it('has noValidate on the form so the browser never shows native bubbles', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(USER)))
    renderLogin()
    const email = await screen.findByLabelText(/email/i)
    expect(email.closest('form')).toHaveAttribute('novalidate')
  })

  it('renders per-field errors and focuses email first on an empty submit, firing no request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(USER))
    vi.stubGlobal('fetch', fetchMock)
    renderLogin()

    await screen.findByLabelText(/email/i)
    await userEvent.click(screen.getByRole('button', { name: /log in/i }))

    expect(await screen.findByText('Email is required.')).toBeInTheDocument()
    expect(screen.getByText('Password is required.')).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByLabelText(/email/i))
    expect(screen.getByLabelText(/email/i)).toHaveAttribute('aria-invalid', 'true')

    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'POST' && c[0].url.endsWith('/api/auth/login'),
      ),
    ).toBe(false)
  })

  it('clears a field error once that field is edited, leaving other errors intact', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(USER))
    vi.stubGlobal('fetch', fetchMock)
    renderLogin()

    await screen.findByLabelText(/email/i)
    await userEvent.click(screen.getByRole('button', { name: /log in/i }))
    expect(await screen.findByText('Email is required.')).toBeInTheDocument()
    expect(screen.getByText('Password is required.')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText(/email/i), 'a')

    expect(screen.queryByText('Email is required.')).not.toBeInTheDocument()
    expect(screen.getByText('Password is required.')).toBeInTheDocument()
  })

  it('flags a malformed email address without submitting', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(USER))
    vi.stubGlobal('fetch', fetchMock)
    renderLogin()

    await userEvent.type(screen.getByLabelText(/email/i), 'not-an-email')
    await userEvent.type(screen.getByLabelText(/password/i), 'whatever')
    await userEvent.click(screen.getByRole('button', { name: /log in/i }))

    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'POST' && c[0].url.endsWith('/api/auth/login'),
      ),
    ).toBe(false)
  })

  it('shows the brand wordmark and app tagline above the card, with a single page-purpose h1', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(USER)))
    const { container } = renderLogin()

    expect(await screen.findByText('Loreweave')).toBeInTheDocument()
    expect(screen.getByText('Weave your worlds.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Log in to your worlds' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading')).toHaveLength(1)
    // The stitched divider above the cross-link footer reuses the
    // EmptyState family's dashed-border accent.
    expect(container.querySelector('.border-dashed.border-hairline')).toBeInTheDocument()
  })
})

describe('LoginPage auth config', () => {
  afterEach(() => vi.unstubAllGlobals())

  function stubConfig(config: unknown) {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input)
        if (url.endsWith('/api/auth/config')) return jsonResponse(config)
        return jsonResponse({ detail: 'nope' }, 401)
      }),
    )
  }

  it('shows an SSO anchor when OIDC is enabled', async () => {
    stubConfig({ password_auth: true, oidc: { enabled: true, provider_name: 'Keycloak' } })
    renderWithProviders(<LoginPage />, { route: '/login?next=%2Fworlds%2Fw1' })
    const sso = await screen.findByRole('link', { name: /continue with keycloak/i })
    expect(sso).toHaveAttribute('href', '/api/auth/oidc/login?next=%2Fworlds%2Fw1')
    expect(screen.getByLabelText('Email')).toBeInTheDocument() // both modes
  })

  it.each(['%2Fjoin', '%2Fjoin%2Ftok-1', '%2Fjoin%23tok-1'])(
    'keeps an invitation out of the addresses it leads to (next=%s)',
    async (next) => {
      if (next === '%2Fjoin') keepInvitation('tok-1')
      stubConfig({
        password_auth: true, sign_up: 'invited', oidc: { enabled: true, provider_name: 'SSO' },
      })
      renderWithProviders(<LoginPage />, { route: `/login?next=${next}` })
      const sso = await screen.findByRole('link', { name: 'Continue with SSO' })
      expect(sso).toHaveAttribute('href', '/api/auth/oidc/login?next=%2Fjoin')
      expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
        'href', '/register?next=%2Fjoin',
      )
      expect(keptInvitation()).toBe('tok-1')
    },
  )

  it('hides the password form in SSO-only mode', async () => {
    stubConfig({ password_auth: false, oidc: { enabled: true, provider_name: 'SSO' } })
    renderWithProviders(<LoginPage />, { route: '/login' })
    await screen.findByRole('link', { name: /continue with sso/i })
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /log in/i })).not.toBeInTheDocument()
  })

  it.each([
    ['open', '/login', true],
    ['invited', '/login', false],
    ['invited', '/login?next=%2Fjoin', false],
    ['invited', '/login?next=%2Fjoin%2Ftok-1', true],
    ['off', '/login?next=%2Fjoin%2Ftok-1', false],
  ])('with sign-up %s, %s offers an account: %s', async (sign_up, route, offered) => {
    stubConfig({ password_auth: true, sign_up, oidc: { enabled: true, provider_name: 'SSO' } })
    renderWithProviders(<LoginPage />, { route })
    await screen.findByRole('link', { name: /continue with sso/i })
    expect(screen.queryByRole('link', { name: 'Create an account' }) !== null).toBe(offered)
  })
})
