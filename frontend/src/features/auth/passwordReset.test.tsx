import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import ForgotPasswordPage from './ForgotPasswordPage'
import LoginPage from './LoginPage'
import ResetPasswordPage from './ResetPasswordPage'

function stubApi({ email = true, post = () => new Response(null, { status: 204 }) } = {}) {
  const posts: unknown[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async (req: Request) => {
      if (req.method === 'POST') {
        posts.push(await req.clone().json())
        return post()
      }
      return jsonResponse({
        password_auth: true,
        password_reset_email: email,
        oidc: { enabled: false, provider_name: 'SSO' },
      })
    }),
  )
  return posts
}

function renderAt(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
    </Routes>,
    { route },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('forgotten password', () => {
  it('goes from the login page to a sent link', async () => {
    const posts = stubApi()
    renderAt('/login')
    await userEvent.click(screen.getByRole('link', { name: 'Forgot your password?' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Send link' }))
    expect(screen.getByText('Email is required.')).toBeInTheDocument()
    expect(posts).toEqual([])
    await userEvent.type(screen.getByLabelText('Email'), 'ana@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Send link' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'If ana@example.com has an account with a password, a link is on its way.',
    )
    expect(posts).toEqual([{ email: 'ana@example.com' }])
  })

  it('says who to ask when the server has no email', async () => {
    stubApi({ email: false })
    renderAt('/forgot-password')
    expect(await screen.findByText(/Ask the person who runs it/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Email')).toBeNull()
  })
})

describe('reset link', () => {
  it('sets a new password with the token from the link', async () => {
    const posts = stubApi()
    renderAt('/reset-password#tok-123')
    await userEvent.type(screen.getByLabelText('New password'), 'short')
    await userEvent.click(screen.getByRole('button', { name: 'Save password' }))
    expect(posts).toEqual([])
    await userEvent.type(screen.getByLabelText('New password'), ' but longer now')
    await userEvent.click(screen.getByRole('button', { name: 'Save password' }))
    expect(await screen.findByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login')
    expect(posts).toEqual([{ token: 'tok-123', new_password: 'short but longer now' }])
  })

  it('offers a new link when this one is used up', async () => {
    const detail = 'This link has expired or was already used'
    stubApi({ post: () => jsonResponse({ detail }, 400) })
    renderAt('/reset-password#old')
    await userEvent.type(screen.getByLabelText('New password'), 'long enough')
    await userEvent.click(screen.getByRole('button', { name: 'Save password' }))
    expect(await screen.findByText(detail)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Get a new link' })).toBeInTheDocument()
  })

  it('explains a link that lost its end', () => {
    stubApi()
    renderAt('/reset-password')
    expect(screen.getByText(/This link is incomplete/)).toBeInTheDocument()
  })
})
