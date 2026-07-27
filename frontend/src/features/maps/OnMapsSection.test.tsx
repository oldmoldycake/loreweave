import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { OnMapsSection } from './OnMapsSection'

const ROWS = [
  { id: 'f1', kind: 'region', label: null, map: { id: 'm1', name: 'Overworld' } },
  { id: 'f2', kind: 'pin', label: 'Capital', map: { id: 'm2', name: 'City' } },
  { id: 'f3', kind: 'path', label: 'Salt Road', map: { id: 'm1', name: 'Overworld' } },
]

function mock(rows: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(jsonResponse(rows))),
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('OnMapsSection', () => {
  it('splits regions into Territory and leaves the rest under On maps', async () => {
    mock(ROWS)
    renderWithProviders(<OnMapsSection worldId="w1" entityId="e1" />)
    expect(await screen.findByText('Territory')).toBeInTheDocument()
    expect(screen.getByText('On maps')).toBeInTheDocument()
    const territory = screen.getByRole('list', { name: /territory/i })
    expect(territory).toHaveTextContent('Overworld')
    expect(territory).not.toHaveTextContent('Capital')
    const onMaps = screen.getByRole('list', { name: /on maps/i })
    expect(onMaps).toHaveTextContent('Capital')
    expect(onMaps).toHaveTextContent('Salt Road')
  })

  it('links by ?feature=, the v2.0 deep-link param', async () => {
    mock(ROWS)
    renderWithProviders(<OnMapsSection worldId="w1" entityId="e1" />)
    // Exact name: the unlabelled region reads "Overworld", while the path on
    // the same map reads "Overworld — Salt Road".
    const link = await screen.findByRole('link', { name: 'Overworld' })
    expect(link).toHaveAttribute('href', '/worlds/w1/maps/m1?feature=f1')
  })

  it('shows the feature label after the map name when present', async () => {
    mock([ROWS[1]])
    renderWithProviders(<OnMapsSection worldId="w1" entityId="e1" />)
    expect(await screen.findByText('Capital', { exact: false })).toBeInTheDocument()
  })

  it('shows only the section that has rows', async () => {
    mock([ROWS[0]])
    renderWithProviders(<OnMapsSection worldId="w1" entityId="e1" />)
    expect(await screen.findByText('Territory')).toBeInTheDocument()
    expect(screen.queryByText('On maps')).not.toBeInTheDocument()
  })

  it('renders nothing at all when the entity is on no map', async () => {
    mock([])
    const { container } = renderWithProviders(<OnMapsSection worldId="w1" entityId="e1" />)
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })
})
