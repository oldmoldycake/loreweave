import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { listWorldsQueryKey } from '../../api/generated/@tanstack/react-query.gen'
import { jsonResponse } from '../../test/helpers'
import MemberBanner from './MemberBanner'

const WORLDS = [
  { id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
    published: true, role: 'owner', created_at: '2026-07-12T12:00:00Z',
    updated_at: '2026-07-12T12:00:00Z' },
]

afterEach(() => vi.unstubAllGlobals())

// A bare `renderWithProviders` doesn't expose its QueryClient, and this
// component can render nothing in every branch except the happy path — so
// there's no DOM marker to `findBy*` on before asserting absence. Waiting on
// the query's own fetchStatus is the only way to prove the assertion runs
// *after* the request settles, not merely before it started.
function renderBanner(worldSlug: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <MemberBanner worldSlug={worldSlug} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return queryClient
}

async function waitForSettled(queryClient: QueryClient) {
  await waitFor(() => {
    const state = queryClient.getQueryState(listWorldsQueryKey())
    expect(state?.fetchStatus).toBe('idle')
    expect(state?.status).not.toBe('pending')
  })
}

describe('MemberBanner', () => {
  it('links back to the editor when the viewer is a member of this world', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(WORLDS)))
    const queryClient = renderBanner('aria')
    await waitForSettled(queryClient)

    // The sentence is split across a text node and the trailing <Link>, so
    // match on the paragraph's full textContent rather than a text node.
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' &&
          element.textContent === "You're viewing the public version — Open in editor",
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open in editor' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities',
    )
  })

  it('renders nothing for a world the viewer is not a member of', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(WORLDS)))
    const queryClient = renderBanner('some-other-world')
    await waitForSettled(queryClient)

    expect(screen.queryByText(/viewing the public version/)).not.toBeInTheDocument()
  })

  it('renders nothing when the worlds query 401s (anonymous) — silent fail, no error UI', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'Not authenticated' }, 401)),
    )
    const queryClient = renderBanner('aria')
    await waitForSettled(queryClient)

    expect(screen.queryByText(/viewing the public version/)).not.toBeInTheDocument()
    expect(screen.queryByText(/error/i)).not.toBeInTheDocument()
  })
})
