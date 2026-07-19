import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen, within } from '@testing-library/react'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import WorldListPage from './WorldListPage'

const WORLD = (
  name: string,
  slug: string,
  extra: { entity_count?: number; last_entity_edit?: string | null } = {},
) => ({
  id: crypto.randomUUID(),
  name,
  slug,
  description: '',
  owner_id: crypto.randomUUID(),
  role: 'owner',
  published: false,
  entity_count: 0,
  last_entity_edit: null,
  created_at: '2026-07-10T12:00:00Z',
  updated_at: '2026-07-10T12:00:00Z',
  ...extra,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('WorldListPage', () => {
  it('renders the worlds returned by the API', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse([WORLD('Middle Earth', 'middle-earth'), WORLD('Aria', 'aria')]),
      ),
    )
    renderWithProviders(<WorldListPage />)

    expect(await screen.findByText('Middle Earth')).toBeInTheDocument()
    expect(screen.getByText('Aria')).toBeInTheDocument()
  })

  it('shows an empty state when there are no worlds', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse([])))
    renderWithProviders(<WorldListPage />)

    expect(await screen.findByText(/no worlds yet/i)).toBeInTheDocument()
  })

  it('shows a card skeleton while worlds load', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    renderWithProviders(<WorldListPage />)
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
  })

  it('shows entity count and last-edited time per world card', async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse([
          WORLD('Middle Earth', 'middle-earth', {
            entity_count: 3,
            last_entity_edit: twoHoursAgo,
          }),
          WORLD('Aria', 'aria', { entity_count: 0, last_entity_edit: null }),
        ]),
      ),
    )
    renderWithProviders(<WorldListPage />)

    const middleEarthCard = (await screen.findByText('Middle Earth')).closest('li')!
    expect(within(middleEarthCard).getByText(/3 entities/i)).toBeInTheDocument()
    expect(within(middleEarthCard).getByText(/2 hours ago/i)).toBeInTheDocument()

    const ariaCard = screen.getByText('Aria').closest('li')!
    expect(within(ariaCard).getByText(/0 entities/i)).toBeInTheDocument()
    expect(within(ariaCard).queryByText(/ago/i)).not.toBeInTheDocument()
  })
})
