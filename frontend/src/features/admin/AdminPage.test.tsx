import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import AdminPage from './AdminPage'

const user = (id: string, name: string, more = {}) => ({
  id, email: `${name.toLowerCase()}@example.com`, display_name: name, is_admin: false,
  has_password: true, owned_world_count: 0, created_at: '2026-07-10T12:00:00Z', ...more,
})
const USERS = [
  user('u1', 'Ana', { is_admin: true }),
  user('u2', 'Bob', { owned_world_count: 2 }),
  user('u3', 'Cy', { is_admin: true, has_password: false }),
]

function stubApi({ isAdmin = true, config = {}, fail = false } = {}) {
  let signUp = 'open'
  const sent: [string, string, unknown][] = []
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async (req: Request) => {
      const path = new URL(req.url).pathname
      if (req.method !== 'GET') {
        const body = await req.clone().json().catch(() => null)
        sent.push([req.method, path, body])
        if (fail) return jsonResponse({ detail: 'Something changed; try again' }, 409)
        if (path.endsWith('/reset-link')) return jsonResponse({ url: 'http://x/reset-password#tok' })
        if (path.endsWith('/settings')) signUp = body.open_signup ? 'open' : 'invited'
        return new Response(null, { status: 204 })
      }
      if (path === '/api/auth/me') return jsonResponse({ ...USERS[0], is_admin: isAdmin })
      if (path === '/api/auth/config')
        return jsonResponse({
          password_auth: true, sign_up: signUp, password_reset_email: false,
          oidc: { enabled: false, provider_name: 'SSO' }, ...config,
        })
      return jsonResponse(USERS)
    }),
  )
  return sent
}

const row = async (name: string) => (await screen.findByText(name)).closest('li')!

afterEach(() => vi.unstubAllGlobals())

describe('AdminPage', () => {
  it('is for admins only', async () => {
    const sent = stubApi({ isAdmin: false })
    renderWithProviders(<AdminPage />)
    expect(await screen.findByRole('heading', { name: 'Admins only' })).toBeInTheDocument()
    expect(screen.queryByText('Accounts')).toBeNull()
    expect(sent).toEqual([])
  })

  it('lists the accounts, without buttons on your own', async () => {
    stubApi()
    renderWithProviders(<AdminPage />)
    expect(await row('Ana')).toHaveTextContent('you')
    expect(within(await row('Ana')).queryByRole('button')).toBeNull()
    expect(await row('Bob')).toHaveTextContent('owns 2 worlds')
    expect(await row('Cy')).toHaveTextContent('admin')
    expect(await row('Cy')).toHaveTextContent('SSO only')
  })

  it('makes a reset link', async () => {
    const sent = stubApi()
    renderWithProviders(<AdminPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Password reset link for Bob' }))
    const dialog = await screen.findByRole('dialog', { name: 'Password reset link for Bob' })
    expect(await within(dialog).findByLabelText('reset link')).toHaveValue(
      'http://x/reset-password#tok',
    )
    expect(sent).toEqual([['POST', '/api/admin/users/u2/reset-link', null]])
  })

  it('makes and removes admins', async () => {
    const sent = stubApi()
    renderWithProviders(<AdminPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Make Bob an admin' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Make admin' }))
    expect(await screen.findByText('Bob is now an admin')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Remove Cy as admin' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Remove admin' }))
    expect(await screen.findByText('Cy is no longer an admin')).toBeInTheDocument()
    expect(sent).toEqual([
      ['PATCH', '/api/admin/users/u2', { is_admin: true }],
      ['PATCH', '/api/admin/users/u3', { is_admin: false }],
    ])
  })

  it('deletes an account once its email is typed', async () => {
    const sent = stubApi()
    renderWithProviders(<AdminPage />)
    await userEvent.click(await screen.findByRole('button', { name: "Delete Bob's account" }))
    const dialog = await screen.findByRole('alertdialog', { name: "Delete Bob's account?" })
    expect(dialog).toHaveTextContent('You become the owner of 2 worlds of theirs')
    const confirm = within(dialog).getByRole('button', { name: 'Delete account' })
    expect(confirm).toBeDisabled()
    await userEvent.type(within(dialog).getByLabelText(/to confirm/), 'bob@example.com')
    await userEvent.click(confirm)
    expect(await screen.findByText("Bob's account was deleted")).toBeInTheDocument()
    expect(sent).toEqual([['DELETE', '/api/admin/users/u2', null]])
  })

  it('shows why something failed, in the dialog', async () => {
    stubApi({ fail: true })
    renderWithProviders(<AdminPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Make Bob an admin' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make admin' }))
    expect(await within(dialog).findByText('Something changed; try again')).toBeInTheDocument()
  })

  it('switches open sign-up off', async () => {
    const sent = stubApi()
    renderWithProviders(<AdminPage />)
    const box = await screen.findByRole('checkbox', { name: 'Anyone can create an account' })
    expect(box).toBeChecked()
    await userEvent.click(box)
    await waitFor(() => expect(box).not.toBeChecked())
    expect(sent).toEqual([['PATCH', '/api/admin/settings', { open_signup: false }]])
  })

  it('explains when the server configuration decides', async () => {
    stubApi({ config: { sign_up: 'off', oidc: { enabled: true, provider_name: 'Authentik' } } })
    renderWithProviders(<AdminPage />)
    expect(await screen.findByText('REGISTRATION_ENABLED')).toBeInTheDocument()
    expect(screen.getByText(/can sign in with Authentik/)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
