import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import WikiLinkMarkdown from './WikiLinkMarkdown'

const LINKS = {
  resolved: [
    {
      name: 'The Shire',
      entity: { id: 'e-shire', name: 'The Shire', slug: 'the-shire', entity_type_id: 't-place' },
    },
  ],
  unresolved: ['Zirak-zigil'],
}

afterEach(() => vi.unstubAllGlobals())

describe('WikiLinkMarkdown', () => {
  it('renders resolved links live and unresolved links as create-offers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input)
        if (url.includes('/links')) return jsonResponse(LINKS)
        return jsonResponse({})
      }),
    )
    renderWithProviders(
      <WikiLinkMarkdown worldId="w1" entityId="e-frodo">
        {'Born in [[the shire]]; haunted by [[Zirak-zigil|the Silvertine]].'}
      </WikiLinkMarkdown>,
    )
    // Case-insensitive match against the resolved entry.
    const live = await screen.findByRole('link', { name: 'the shire' })
    expect(live).toHaveAttribute('href', '/worlds/w1/entities/e-shire')
    // Unresolved: aliased display text, links to prefilled create form.
    const dead = screen.getByRole('link', { name: 'the Silvertine' })
    expect(dead).toHaveAttribute(
      'href',
      '/worlds/w1/entities/new?name=Zirak-zigil',
    )
  })

  it('leaves ordinary markdown links alone', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ resolved: [], unresolved: [] })),
    )
    renderWithProviders(
      <WikiLinkMarkdown worldId="w1" entityId="e-frodo">
        {'See [the docs](https://example.com).'}
      </WikiLinkMarkdown>,
    )
    const external = await screen.findByRole('link', { name: 'the docs' })
    expect(external).toHaveAttribute('href', 'https://example.com')
    // react-markdown injects the internal hast `node` object into component
    // props; it must not leak into the DOM as node="[object Object]".
    expect(external).not.toHaveAttribute('node')
  })
})
