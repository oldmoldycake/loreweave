import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import WorldListPage from './WorldListPage'

const WORLD = (name: string, slug: string) => ({
  id: crypto.randomUUID(),
  name,
  slug,
  description: '',
  owner_id: crypto.randomUUID(),
  created_at: '2026-07-10T12:00:00Z',
  updated_at: '2026-07-10T12:00:00Z',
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
})
