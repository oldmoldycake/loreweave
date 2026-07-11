import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import SearchResults from './SearchResults'
import { renderSnippet } from './snippet'

afterEach(() => vi.unstubAllGlobals())

describe('renderSnippet', () => {
  it('turns «» markers into mark elements without injecting HTML', () => {
    renderWithProviders(<p>{renderSnippet('faced a «dragon» under <b>the</b> mountain')}</p>)
    expect(screen.getByText('dragon').tagName).toBe('MARK')
    // literal text, not parsed as HTML:
    expect(screen.getByText(/<b>the<\/b>/)).toBeInTheDocument()
  })
})

describe('SearchResults', () => {
  it('renders ranked results', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse([
          {
            id: 'e1', name: 'Smaug the Dragon', slug: 'smaug',
            entity_type_id: 't1', rank: 0.9, snippet: 'Smaug the «Dragon»',
          },
        ]),
      ),
    )
    renderWithProviders(<SearchResults worldId="w1" query="dragon" />)
    expect(await screen.findByText('Smaug the Dragon')).toBeInTheDocument()
    expect(screen.getByText('Dragon').tagName).toBe('MARK')
  })
})
