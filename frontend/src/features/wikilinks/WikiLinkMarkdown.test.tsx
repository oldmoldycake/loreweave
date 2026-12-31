import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { render, screen, waitFor } from '@testing-library/react'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { getEntityLinksQueryKey } from '../../api/generated/@tanstack/react-query.gen'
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
  const stubRole = (role: string) =>
    vi.stubGlobal('fetch', async (request: Request) =>
      jsonResponse(request.url.includes('/links') ? LINKS : { id: 'w1', role }),
    )

  it('renders resolved links live and unresolved links as create-offers', async () => {
    stubRole('editor')
    renderWithProviders(
      <WikiLinkMarkdown worldId="w1" entityId="e-frodo">
        {'Born in [[the shire]]; haunted by [[Zirak-zigil|the Silvertine]].'}
      </WikiLinkMarkdown>,
    )
    // Case-insensitive match against the resolved entry.
    const live = await screen.findByRole('link', { name: 'the shire' })
    expect(live).toHaveAttribute('href', '/worlds/w1/entities/e-shire')
    // Unresolved: aliased display text, links to prefilled create form.
    const dead = await screen.findByRole('link', { name: 'the Silvertine' })
    expect(dead).toHaveAttribute(
      'href',
      '/worlds/w1/entities/new?name=Zirak-zigil',
    )
  })

  it('tells someone who may only read that it does not exist, and offers nothing', async () => {
    stubRole('viewer')
    renderWithProviders(
      <WikiLinkMarkdown worldId="w1" entityId="e-frodo">
        {'Born in [[the shire]]; haunted by [[Zirak-zigil|the Silvertine]].'}
      </WikiLinkMarkdown>,
    )
    await screen.findByRole('link', { name: 'the shire' })
    const dead = screen.getByText('the Silvertine')
    expect(dead).toHaveAttribute('title', '"Zirak-zigil" doesn\'t exist yet')
    expect(dead).toHaveClass('decoration-dashed')
    expect(screen.queryByRole('link', { name: 'the Silvertine' })).toBeNull()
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

  it('renders a name in neither list as plain text, not a create-offer', async () => {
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
        {'Born in [[the shire]]; cousin of [[Merry]].'}
      </WikiLinkMarkdown>,
    )
    // Settle marker: the resolved entry only becomes a live link once the
    // links query has actually resolved (not merely rendered once).
    await screen.findByRole('link', { name: 'the shire' })
    // "Merry" is present in neither `resolved` nor `unresolved` — e.g. the
    // links API reports the target's CURRENT name, so prose written before
    // a rename matches nothing. That must not be treated as "confirmed
    // missing"; render plain text rather than inviting a duplicate create.
    expect(screen.queryByRole('link', { name: 'Merry' })).not.toBeInTheDocument()
    expect(screen.getByText('Merry', { exact: false })).toBeInTheDocument()
  })

  it('renders wikilinks as plain text, with no create-offer, when the links fetch fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'boom' }, 500)),
    )
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WikiLinkMarkdown worldId="w1" entityId="e-frodo">
            {'Born in [[the shire]]; haunted by [[Zirak-zigil|the Silvertine]].'}
          </WikiLinkMarkdown>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    // Wait for the query to actually reach isError — not just isPending —
    // since that's the state the bug (unhandled links.isError) hits: every
    // wikilink falls through to a red "create it" offer.
    const key = getEntityLinksQueryKey({
      path: { world_id: 'w1', entity_id: 'e-frodo' },
    })
    await waitFor(() =>
      expect(queryClient.getQueryState(key)?.status).toBe('error'),
    )
    expect(screen.queryByRole('link', { name: 'the shire' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'the Silvertine' })).not.toBeInTheDocument()
    expect(screen.getByText('the shire', { exact: false })).toBeInTheDocument()
    expect(screen.getByText('the Silvertine', { exact: false })).toBeInTheDocument()
  })

  // Public-page seam: resolveLink replaces the private per-entity links
  // query entirely. worldId/entityId are omitted below to prove they're
  // not required once resolveLink is provided.
  describe('resolveLink prop (public-page seam)', () => {
    it('renders an anchor from resolveLink, never touching the private links query', async () => {
      const fetchMock = vi.fn().mockRejectedValue(new Error('must not fetch'))
      vi.stubGlobal('fetch', fetchMock)
      renderWithProviders(
        <WikiLinkMarkdown resolveLink={(name) => (name === 'Sam' ? '/p/aria/e/sam' : null)}>
          {'Friend of [[Sam]].'}
        </WikiLinkMarkdown>,
      )
      const link = await screen.findByRole('link', { name: 'Sam' })
      expect(link).toHaveAttribute('href', '/p/aria/e/sam')
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('renders a plain span with no href or dangling-link styling when resolveLink returns null', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('must not fetch')))
      const { container } = renderWithProviders(
        <WikiLinkMarkdown resolveLink={() => null}>
          {'Haunted by [[Ghost]].'}
        </WikiLinkMarkdown>,
      )
      await screen.findByText('Ghost', { exact: false })
      expect(screen.queryByRole('link', { name: 'Ghost' })).not.toBeInTheDocument()
      const span = container.querySelector('span')
      expect(span).not.toBeNull()
      expect(span).not.toHaveAttribute('href')
      expect(span?.className).toBe('')
    })
  })
})
