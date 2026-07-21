import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import JoinPage from './JoinPage'

const PREVIEW = {
  world_name: 'Aria',
  role: 'editor',
  inviter_display_name: 'Ana',
  email_hint: 'b…@example.com',
}

function stubApi({ authed = true, previewStatus = 200 } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (url.endsWith('/api/auth/me'))
      return authed
        ? jsonResponse({ id: 'u2', email: 'bob@example.com', display_name: 'Bob' })
        : jsonResponse({ detail: 'Not authenticated' }, 401)
    if (req?.method === 'POST' && url.endsWith('/accept'))
      return jsonResponse({ world_id: 'w9' })
    if (url.includes('/api/invitations/'))
      return previewStatus === 200
        ? jsonResponse(PREVIEW)
        : jsonResponse({ detail: 'Invitation not found' }, 404)
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/join/:token" element={<JoinPage />} />
      <Route path="/worlds/:worldId" element={<p>world page</p>} />
    </Routes>,
    { route: '/join/tok-1' },
  )
}

describe('JoinPage', () => {
  it('previews the invitation and accepts when authenticated', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    expect(await screen.findByText(/Ana invited you/)).toBeInTheDocument()
    expect(screen.getByText(/Aria/)).toBeInTheDocument()
    expect(screen.getByText(/editor/)).toBeInTheDocument()
    expect(screen.getByText('Loreweave')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /accept invitation/i }))
    expect(await screen.findByText('world page')).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'POST' &&
          c[0].url.includes('/api/invitations/tok-1/accept'),
      ),
    ).toBe(true)
  })

  it('sends unauthenticated visitors to login/register with a return path', async () => {
    vi.stubGlobal('fetch', stubApi({ authed: false }))
    renderPage()
    expect(await screen.findByText(/Ana invited you/)).toBeInTheDocument()
    const login = screen.getByRole('link', { name: /log in/i })
    expect(login).toHaveAttribute('href', '/login?next=%2Fjoin%2Ftok-1')
    const register = screen.getByRole('link', { name: /create an account/i })
    expect(register).toHaveAttribute('href', '/register?next=%2Fjoin%2Ftok-1')
    // Button secondary (T0.2), not the old hand-rolled ghost + border fake.
    expect(register.className).toContain('border-hairline')
    expect(register.className).toContain('hover:border-primary/50')
    expect(
      screen.queryByRole('button', { name: /accept invitation/i }),
    ).not.toBeInTheDocument()
  })

  it('shows one invalid state for any bad token', async () => {
    vi.stubGlobal('fetch', stubApi({ previewStatus: 404 }))
    renderPage()
    expect(
      await screen.findByText(/invalid or has expired/i),
    ).toBeInTheDocument()
  })
})
