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

/** Answers GETs, and records the body of every other request by path. */
function stubApi({
  me = {},
  config = {},
  worlds = [] as object[],
  post = () => new Response(null, { status: 204 }),
} = {}) {
  const posts: Record<string, unknown> = {}
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async (req: Request) => {
      const path = new URL(req.url).pathname
      if (req.method !== 'GET') {
        posts[path] = await req.clone().json()
        return post()
      }
      if (path === '/api/auth/me') return jsonResponse({ ...ME, ...me })
      if (path === '/api/auth/config')
        return jsonResponse({
          password_auth: true,
          password_reset_email: false,
          email_change: 'at_once',
          oidc: { enabled: true, provider_name: 'Authentik' },
          ...config,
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

async function askForEmail(address: string, password = 'my password') {
  await userEvent.type(await screen.findByLabelText('New email'), address)
  if (password) await userEvent.type(screen.getByLabelText('Your password'), password)
  await userEvent.click(screen.getByRole('button', { name: 'Change email' }))
}

describe('AccountPage', () => {
  it('changes the name', async () => {
    const sent = stubApi({ post: () => jsonResponse({ ...ME, display_name: 'Ana K.' }) })
    renderPage()
    const name = await screen.findByLabelText('Display name')
    expect(name).toHaveValue('Ana')
    await userEvent.clear(name)
    await userEvent.click(screen.getByRole('button', { name: 'Change name' }))
    expect(screen.getByText('Display name is required.')).toBeInTheDocument()
    expect(name).toHaveFocus()
    expect(sent).toEqual({})
    await userEvent.type(name, ' Ana K. ')
    await userEvent.click(screen.getByRole('button', { name: 'Change name' }))
    await waitFor(() => expect(name).toHaveValue('Ana K.'))
    expect(sent['/api/auth/me']).toEqual({ display_name: ' Ana K. ' })
  })

  it('changes the email at once when the server sends no emails', async () => {
    const sent = stubApi({ post: () => jsonResponse({ email_sent: false }) })
    renderPage()
    await askForEmail('new@example.com')
    await waitFor(() => expect(screen.getByLabelText('New email')).toHaveValue(''))
    expect(screen.getByLabelText('Your password')).toHaveValue('')
    expect(sent['/api/auth/email']).toEqual({ email: 'new@example.com', password: 'my password' })
  })

  it('says that a link was sent, and lets one correct the address', async () => {
    stubApi({
      config: { email_change: 'by_link' },
      post: () => jsonResponse({ email_sent: true }),
    })
    renderPage()
    expect(await screen.findByText(/We'll send a link to the new address/)).toBeInTheDocument()
    await askForEmail('nwe@example.com')
    expect(await screen.findByRole('status')).toHaveTextContent(
      'We sent a link to nwe@example.com. Open it within a day to confirm the address.' +
        ' Until then you still log in with ana@example.com.',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Use another address' }))
    expect(screen.getByLabelText('New email')).toHaveValue('nwe@example.com')
    expect(screen.getByLabelText('Your password')).toHaveValue('')
  })

  it('checks the new email before sending anything', async () => {
    const sent = stubApi()
    renderPage()
    const email = await screen.findByLabelText('New email')
    await askForEmail('Ana@example.com')
    expect(screen.getByText('This is already your email.')).toBeInTheDocument()
    expect(email).toHaveFocus()
    await userEvent.clear(email)
    await userEvent.clear(screen.getByLabelText('Your password'))
    await askForEmail('new@example.com', '')
    expect(screen.getByText('Your password is required.')).toBeInTheDocument()
    expect(screen.getByLabelText('Your password')).toHaveFocus()
    expect(sent).toEqual({})
  })

  it('shows why the server refused the new email', async () => {
    stubApi({ post: () => jsonResponse({ detail: 'Email is already registered' }, 409) })
    renderPage()
    await askForEmail('bob@example.com')
    expect(await screen.findByText('Email is already registered')).toBeInTheDocument()
    expect(screen.getByLabelText('New email')).toHaveValue('bob@example.com')
  })

  it.each([
    ['the server can not check it', {}, { email_change: 'off' }, /can't send emails to check/],
    ['the account signs in through SSO', { has_password: false }, {}, /so your email can't be/],
  ])('offers no new email when %s', async (_, me, config, reason) => {
    stubApi({ me, config })
    renderPage()
    expect(await screen.findByText(reason)).toBeInTheDocument()
    expect(screen.queryByLabelText('New email')).toBeNull()
    expect(screen.getByLabelText('Display name')).toBeInTheDocument()
  })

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
    expect(await screen.findByText(/so there's no password here/)).toBeInTheDocument()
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
