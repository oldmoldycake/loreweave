import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import AppLayout from '../../AppLayout'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import RequireAuth from './RequireAuth'
import { useMe } from './useAuth'

afterEach(() => vi.unstubAllGlobals())

function Page() {
  const me = useMe()
  return (
    <>
      <textarea aria-label="Story" />
      <button onClick={() => me.refetch()}>Check again</button>
      <p>{me.isError ? 'not logged in' : 'logged in'}</p>
    </>
  )
}

function open({ loggedIn }: { loggedIn: boolean }) {
  const server = { loggedIn }
  vi.stubGlobal('fetch', async (request: Request) => {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/auth/logout') server.loggedIn = false
    if (pathname !== '/api/auth/me') return jsonResponse([])
    return server.loggedIn
      ? jsonResponse({ id: 'u1', display_name: 'Ana', is_admin: false })
      : jsonResponse({ detail: 'Not authenticated' }, 401)
  })
  const { router } = renderWithProviders(
    <Routes>
      <Route path="/login" element={<p>the login page</p>} />
      <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
        <Route path="/" element={<Page />} />
      </Route>
    </Routes>,
  )
  return { server, router }
}

describe('RequireAuth', () => {
  it('leads to the login page if nobody is logged in', async () => {
    open({ loggedIn: false })
    expect(await screen.findByText('the login page')).toBeInTheDocument()
  })

  it('leaves the page, and what was typed in it, if a later check fails', async () => {
    const { server } = open({ loggedIn: true })
    await userEvent.type(await screen.findByLabelText('Story'), 'Once')
    server.loggedIn = false
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByText('not logged in')).toBeInTheDocument()
    expect(screen.getByLabelText('Story')).toHaveValue('Once')
  })

  it('leads to the login page after logging out, and keeps doing so', async () => {
    const { router } = open({ loggedIn: true })
    await userEvent.click(await screen.findByRole('button', { name: 'Log out' }))
    expect(await screen.findByText('the login page')).toBeInTheDocument()
    await act(() => router.navigate('/'))
    await waitFor(() => expect(screen.queryByLabelText('Story')).toBeNull())
    expect(await screen.findByText('the login page')).toBeInTheDocument()
  })
})
