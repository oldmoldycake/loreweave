import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import BacklinksSection from './BacklinksSection'

afterEach(() => vi.unstubAllGlobals())

describe('BacklinksSection', () => {
  it('lists referencing entities as links', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse([
          { id: 'e-frodo', name: 'Frodo', slug: 'frodo', entity_type_id: 't-person' },
          { id: 'e-sam', name: 'Sam', slug: 'sam', entity_type_id: 't-person' },
        ]),
      ),
    )
    renderWithProviders(<BacklinksSection worldId="w1" entityId="e-shire" />)
    expect(await screen.findByText(/referenced by/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Frodo' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/e-frodo',
    )
    expect(screen.getByRole('link', { name: 'Sam' })).toBeInTheDocument()
  })

  it('renders nothing when nobody references the entity', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse([])))
    const { container } = renderWithProviders(
      <BacklinksSection worldId="w1" entityId="e-shire" />,
    )
    await vi.waitFor(() => expect(container.innerHTML).toBe(''))
  })
})
