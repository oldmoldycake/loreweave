import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import PublicSharingCard from './PublicSharingCard'

const ENTITY = (id: string, hidden: boolean) => ({
  id, entity_type_id: 't-person', name: id, slug: id, summary: '', body: '',
  dev_notes: '', tags: [], custom_fields: {}, hidden_from_public: hidden,
  start_year: null, start_month: null, start_day: null,
  end_year: null, end_month: null, end_day: null,
  start_era_id: null, end_era_id: null,
  created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
})

function stubApi({ published = false } = {}) {
  const world = {
    id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
    published, role: 'owner', created_at: '2026-07-12T12:00:00Z',
    updated_at: '2026-07-12T12:00:00Z',
  }
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (req?.method === 'PATCH' && url.endsWith('/api/worlds/w1')) {
      const body = await req.clone().json()
      return jsonResponse({ ...world, ...body })
    }
    if (url.endsWith('/api/worlds/w1')) return jsonResponse(world)
    if (url.includes('/entities'))
      return jsonResponse({
        items: [ENTITY('e1', true), ENTITY('e2', false), ENTITY('e3', true)],
        total: 3, limit: 200, offset: 0,
      })
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

beforeEach(() => {
  // jsdom doesn't implement the Clipboard API at all — add a spy-able stub,
  // mirroring the navigator.clipboard.writeText idiom InvitationsSection uses.
  Object.defineProperty(window.navigator, 'clipboard', {
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
    configurable: true,
  })
})

describe('PublicSharingCard', () => {
  it('reflects the unpublished state and publishes via a direct PATCH', async () => {
    const fetchMock = stubApi({ published: false })
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(<PublicSharingCard worldId="w1" />)

    const toggle = await screen.findByRole('checkbox', { name: /published/i })
    expect(toggle).not.toBeChecked()

    await userEvent.click(toggle)

    const patch = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'PATCH')
    expect(patch).toBeDefined()
    expect(await patch!.clone().json()).toEqual({ published: true })
  })

  it('shows the public URL, a working copy-link button, and the hidden-entity count when published', async () => {
    vi.stubGlobal('fetch', stubApi({ published: true }))
    renderWithProviders(<PublicSharingCard worldId="w1" />)

    const toggle = await screen.findByRole('checkbox', { name: /published/i })
    expect(toggle).toBeChecked()
    expect(
      await screen.findByDisplayValue(`${window.location.origin}/p/aria`),
    ).toBeInTheDocument()
    expect(await screen.findByText('2 entities hidden from public')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /copy link/i }))
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      `${window.location.origin}/p/aria`,
    )
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
  })

  it('hides the URL, copy button, and hidden-entity count while unpublished', async () => {
    vi.stubGlobal('fetch', stubApi({ published: false }))
    renderWithProviders(<PublicSharingCard worldId="w1" />)
    await screen.findByRole('checkbox', { name: /published/i })
    expect(screen.queryByRole('button', { name: /copy link/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/hidden from public/)).not.toBeInTheDocument()
  })

  it('routes unpublishing through a ConfirmDialog with the pinned copy', async () => {
    const fetchMock = stubApi({ published: true })
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(<PublicSharingCard worldId="w1" />)

    const toggle = await screen.findByRole('checkbox', { name: /published/i })
    await userEvent.click(toggle)

    const dialog = await screen.findByRole('alertdialog', { name: 'Unpublish this world?' })
    expect(
      within(dialog).getByText('The public link will stop working immediately.'),
    ).toBeInTheDocument()

    // Cancelling must not touch the API.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(
      fetchMock.mock.calls.some((c) => c[0] instanceof Request && c[0].method === 'PATCH'),
    ).toBe(false)

    await userEvent.click(toggle)
    const dialog2 = await screen.findByRole('alertdialog', { name: 'Unpublish this world?' })
    await userEvent.click(within(dialog2).getByRole('button', { name: 'Unpublish' }))

    const patch = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'PATCH')
    expect(patch).toBeDefined()
    expect(await patch!.clone().json()).toEqual({ published: false })
  })
})
