import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import AccountPage from './AccountPage'

const ME = {
  id: 'u1', email: 'ana@example.com', display_name: 'Ana', is_admin: false,
  has_password: true, created_at: '2026-07-10T12:00:00Z',
}
const world = (id: string, name: string, role: string) => ({ id, name, role })

/** Answers GETs, and records the body of every POST by path. */
function stubApi({ me = {}, worlds = [] as object[], post = () => new Response(null, { status: 204 }) } = {}) {
  const posts: Record<string, unknown> = {}
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async (req: Request) => {
      const path = new URL(req.url).pathname
      if (req.method === 'POST') {
        posts[path] = await req.clone().json()
        return post()
      }
      if (path === '/api/auth/me') return jsonResponse({ ...ME, ...me })
      if (path === '/api/auth/config')
        return jsonResponse({
          password_auth: true,
          password_reset_email: false,
          oidc: { enabled: true, provider_name: 'Authentik' },
        })
      return jsonResponse(worlds)
    }),
  )
  return posts
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/account" element={<AccountPage />} />
      <Route path="/login" element={<p>login page</p>} />
    </Routes>,
    { route: '/account' },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('AccountPage', () => {
  it('changes the password', async () => {
    const posts = stubApi()
    renderPage()
    const current = await screen.findByLabelText('Current password')
    await userEvent.type(current, 'old password')
    await userEvent.type(screen.getByLabelText('New password'), 'new password')
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }))
    await waitFor(() => expect(current).toHaveValue(''))
    expect(posts['/api/auth/password']).toEqual({
      current_password: 'old password',
      new_password: 'new password',
    })
  })

  it('checks both passwords before sending anything', async () => {
    const posts = stubApi()
    renderPage()
    await userEvent.type(await screen.findByLabelText('New password'), 'short')
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }))
    expect(screen.getByText('Current password is required.')).toBeInTheDocument()
    expect(screen.getByLabelText('Current password')).toHaveFocus()
    expect(screen.getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true')
    expect(posts).toEqual({})
  })

  it('shows why the server refused', async () => {
    stubApi({ post: () => jsonResponse({ detail: "That isn't your current password" }, 403) })
    renderPage()
    await userEvent.type(await screen.findByLabelText('Current password'), 'wrong')
    await userEvent.type(screen.getByLabelText('New password'), 'new password')
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByText("That isn't your current password")).toBeInTheDocument()
    expect(screen.getByLabelText('New password')).toHaveValue('new password')
  })

  it('deletes the account once the password is given', async () => {
    const posts = stubApi({ worlds: [world('w1', 'Joined', 'editor')] })
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete my account' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete your account?' })
    const confirm = within(dialog).getByRole('button', { name: 'Delete account' })
    expect(confirm).toBeDisabled()
    await userEvent.type(within(dialog).getByLabelText('Your password'), 'my password')
    await userEvent.click(confirm)
    expect(await screen.findByText('login page')).toBeInTheDocument()
    expect(posts['/api/auth/delete-account']).toEqual({ password: 'my password' })
  })

  it('lists owned worlds instead of offering to delete the account', async () => {
    stubApi({ worlds: [world('w1', 'Aria', 'owner'), world('w2', 'Joined', 'viewer')] })
    renderPage()
    expect(await screen.findByRole('link', { name: 'Aria' })).toHaveAttribute(
      'href',
      '/worlds/w1/settings',
    )
    expect(screen.queryByText('Joined')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull()
  })

  it('has an SSO account type its email instead', async () => {
    const posts = stubApi({ me: { has_password: false } })
    renderPage()
    expect(await screen.findByText(/You sign in with Authentik/)).toBeInTheDocument()
    expect(screen.queryByLabelText('New password')).toBeNull()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete my account' }))
    const confirm = await screen.findByRole('button', { name: 'Delete account' })
    await userEvent.type(screen.getByLabelText(/to confirm/), 'bob@example.com')
    expect(confirm).toBeDisabled()
    await userEvent.clear(screen.getByLabelText(/to confirm/))
    await userEvent.type(screen.getByLabelText(/to confirm/), 'ana@example.com')
    await userEvent.click(confirm)
    expect(await screen.findByText('login page')).toBeInTheDocument()
    expect(posts['/api/auth/delete-account']).toEqual({ password: null })
  })
})
