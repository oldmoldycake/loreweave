import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import WorldDashboardPage from './WorldDashboardPage'

const WORLD = (extra: Record<string, unknown> = {}) => ({
  id: 'w1',
  name: 'Aria',
  slug: 'aria',
  description: 'A pitch for this world',
  owner_id: 'u1',
  role: 'owner',
  published: false,
  entity_count: 0,
  last_entity_edit: null,
  created_at: '2026-07-10T12:00:00Z',
  updated_at: '2026-07-10T12:00:00Z',
  ...extra,
})

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId" element={<WorldDashboardPage />} />
    </Routes>,
    { route: '/worlds/w1' },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('WorldDashboardPage', () => {
  it('renders the world name and description', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(WORLD())))
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Aria', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('A pitch for this world')).toBeInTheDocument()
  })

  it('shows entity count and last-edited time', async () => {
    const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(WORLD({ entity_count: 12, last_entity_edit: threeHoursAgo })),
      ),
    )
    renderPage()
    expect(await screen.findByText(/12 entities/i)).toBeInTheDocument()
    expect(screen.getByText(/3 hours ago/i)).toBeInTheDocument()
  })

  it('shows the entity count without an edited time when there are no entities yet', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(WORLD({ entity_count: 0, last_entity_edit: null }))),
    )
    renderPage()
    expect(await screen.findByText(/0 entities/i)).toBeInTheDocument()
    expect(screen.queryByText(/ago/i)).not.toBeInTheDocument()
  })

  it('shows a skeleton while loading', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    renderPage()
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
  })

  it('shows an error and a link back when the world cannot be loaded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'World not found' }, 404)),
    )
    renderPage()
    expect(await screen.findByText(/world not found/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /back to your worlds/i })).toBeInTheDocument()
  })
})
