import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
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
})

function renderLogin() {
  renderWithProviders(
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<div>HOME PAGE</div>} />
    </Routes>,
    { route: '/login' },
  )
}

describe('LoginPage', () => {
  it('logs in and navigates home on success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(USER)),
    )
    renderLogin()

    await userEvent.type(screen.getByLabelText(/email/i), 'ana@example.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: /log in/i }))

    expect(await screen.findByText('HOME PAGE')).toBeInTheDocument()
  })

  it('shows the server error message on failed login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'Invalid email or password' }, 401)),
    )
    renderLogin()

    await userEvent.type(screen.getByLabelText(/email/i), 'ana@example.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'wrong')
    await userEvent.click(screen.getByRole('button', { name: /log in/i }))

    expect(await screen.findByText(/invalid email or password/i)).toBeInTheDocument()
    expect(screen.queryByText('HOME PAGE')).not.toBeInTheDocument()
  })
})
