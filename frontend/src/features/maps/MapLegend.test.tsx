import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MapLegend } from './MapLegend'

const GROUPS = [
  { id: 'g1', name: 'Political', color: '#c94f4f', fill: 'band' as const },
  { id: 'g2', name: 'Trade', color: null, fill: 'none' as const },
]

describe('MapLegend', () => {
  it('lists only the groups used on this map', () => {
    render(<MapLegend groups={GROUPS} groupIdsOnMap={new Set(['g1'])} />)
    expect(screen.getByText('Political')).toBeInTheDocument()
    expect(screen.queryByText('Trade')).not.toBeInTheDocument()
  })

  it('renders nothing when no group is in use — no empty chrome over the art', () => {
    const { container } = render(<MapLegend groups={GROUPS} groupIdsOnMap={new Set()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('is read-only: swatches and names, no controls', () => {
    render(<MapLegend groups={GROUPS} groupIdsOnMap={new Set(['g1', 'g2'])} />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
  })
})
