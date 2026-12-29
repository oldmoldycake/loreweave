import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import App from './App'
import { jsonResponse, renderWithProviders } from './test/helpers'

const WORLD_ID = 'w1'
const WORLD = {
  id: WORLD_ID,
  name: 'Aria',
  slug: 'aria',
  description: '',
  owner_id: 'u1',
  published: false,
  role: 'owner',
  created_at: '2026-07-12T12:00:00Z',
  updated_at: '2026-07-12T12:00:00Z',
}

function stubApi({ isAdmin = false } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (url.endsWith('/api/auth/me'))
      return jsonResponse({
        id: 'u1', email: 'ana@example.com', display_name: 'Ana', is_admin: isAdmin,
      })
    if (url.endsWith('/api/worlds')) return jsonResponse([WORLD])
    if (url.endsWith(`/api/worlds/${WORLD_ID}`)) return jsonResponse(WORLD)
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('legacy /members route', () => {
  it('redirects /worlds/:worldId/members to the settings page for that same world', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderWithProviders(<App />, { route: `/worlds/${WORLD_ID}/members` })

    expect(await screen.findByRole('heading', { name: 'Aria — settings' })).toBeInTheDocument()
    // The tab bar's Settings tab reflects the landed-on route, proving the
    // worldId was carried through the redirect rather than dropped/hardcoded.
    expect(await screen.findByRole('link', { name: 'Settings' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})

describe('header', () => {
  it.each([true, false])('links to the admin page for admins only (%s)', async (isAdmin) => {
    vi.stubGlobal('fetch', stubApi({ isAdmin }))
    renderWithProviders(<App />, { route: '/' })
    expect(await screen.findByRole('link', { name: 'Ana' })).toHaveAttribute('href', '/account')
    expect(screen.queryByRole('link', { name: 'Admin' }) !== null).toBe(isAdmin)
  })
})
