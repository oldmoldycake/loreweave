import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { OnMapsSection } from './OnMapsSection'

afterEach(() => vi.unstubAllGlobals())

describe('OnMapsSection', () => {
  it('renders a link per pin, with the pin id deep-linked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () =>
        jsonResponse([
          { id: 'p1', x: 0.5, y: 0.5, label: null, map: { id: 'm1', name: 'Middle-earth' } },
        ]),
      ),
    )
    renderWithProviders(<OnMapsSection worldId="w1" entityId="e1" />)
    const link = await screen.findByRole('link', { name: /Middle-earth/i })
    expect(link).toHaveAttribute('href', '/worlds/w1/maps/m1?pin=p1')
  })

  it('shows the pin label after the map name when present', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () =>
        jsonResponse([
          { id: 'p1', x: 0.5, y: 0.5, label: 'Watchtower', map: { id: 'm1', name: 'Middle-earth' } },
        ]),
      ),
    )
    renderWithProviders(<OnMapsSection worldId="w1" entityId="e1" />)
    expect(await screen.findByText('Watchtower', { exact: false })).toBeInTheDocument()
  })

  it('renders nothing when the entity is on no maps', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => jsonResponse([])))
    const { container } = renderWithProviders(<OnMapsSection worldId="w1" entityId="e1" />)
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })
})
