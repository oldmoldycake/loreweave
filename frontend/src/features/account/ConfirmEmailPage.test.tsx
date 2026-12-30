import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes, useLocation } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import ConfirmEmailPage from './ConfirmEmailPage'

const ME = { id: 'u1', email: 'old@example.com', display_name: 'Ana' }

function stubApi({ loggedIn = true, post = () => jsonResponse({ ...ME, email: 'new@example.com' }) } = {}) {
  const posts: unknown[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async (req: Request) => {
      if (req.method === 'POST') {
        posts.push([new URL(req.url).pathname, await req.clone().json()])
        return post()
      }
      return loggedIn ? jsonResponse(ME) : jsonResponse({ detail: 'Not authenticated' }, 401)
    }),
  )
  return posts
}

function LoginStub() {
  return <p>next: {new URLSearchParams(useLocation().search).get('next')}</p>
}

function renderAt(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/confirm-email" element={<ConfirmEmailPage />} />
      <Route path="/login" element={<LoginStub />} />
    </Routes>,
    { route },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('ConfirmEmailPage', () => {
  it('confirms only when asked to', async () => {
    const posts = stubApi()
    renderAt('/confirm-email#tok-123')
    expect(await screen.findByText('old@example.com')).toBeInTheDocument()
    expect(posts).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'From now on you log in with new@example.com.',
    )
    expect(posts).toEqual([['/api/auth/email/confirm', { token: 'tok-123' }]])
  })

  it('has one log in first, and come back', async () => {
    stubApi({ loggedIn: false })
    renderAt('/confirm-email#tok-123')
    await userEvent.click(await screen.findByRole('link', { name: 'Log in' }))
    expect(screen.getByText('next: /confirm-email#tok-123')).toBeInTheDocument()
  })

  it('shows why the server refused', async () => {
    const detail = 'This link has expired, was already used, or is for another account'
    stubApi({ post: () => jsonResponse({ detail }, 400) })
    renderAt('/confirm-email#old')
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm' }))
    expect(await screen.findByText(detail)).toBeInTheDocument()
  })

  it('notices a link that lost its end', async () => {
    stubApi()
    renderAt('/confirm-email')
    expect(await screen.findByText(/This link is incomplete/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull()
  })
})
