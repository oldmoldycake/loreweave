import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import WorldCoverCard from './WorldCoverCard'

const WORLD = (coverStatus: string | null = null) => ({
  id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
  role: 'owner', published: false, entity_count: 0, hidden_entity_count: 0,
  last_entity_edit: null, cover_status: coverStatus, cover_version: coverStatus && `v-${coverStatus}`,
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
})

// `overrides` is keyed "METHOD /path/suffix" — same matcher shape as
// MapsPage.test's stub (the origin sits between method and path, so match the
// method exactly and the path as a substring).
function stubApi(
  coverStatus: string | null,
  overrides: Record<string, () => Promise<Response> | Response> = {},
) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    const method = req?.method ?? 'GET'
    for (const [pattern, handler] of Object.entries(overrides)) {
      const spaceIndex = pattern.indexOf(' ')
      if (method === pattern.slice(0, spaceIndex) && url.includes(pattern.slice(spaceIndex + 1)))
        return handler()
    }
    if (method === 'GET' && url.endsWith('/api/worlds/w1')) return jsonResponse(WORLD(coverStatus))
    return jsonResponse([])
  })
}

function postCalls(fetchMock: ReturnType<typeof vi.fn>, method: string, suffix: string) {
  return fetchMock.mock.calls.filter(
    (c) => c[0] instanceof Request && c[0].method === method && c[0].url.endsWith(suffix),
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('WorldCoverCard', () => {
  it('offers upload with guidance and no placeholder box when there is no cover', async () => {
    vi.stubGlobal('fetch', stubApi(null))
    const { container } = renderWithProviders(<WorldCoverCard worldId="w1" />)

    expect(await screen.findByText('Cover image')).toBeInTheDocument()
    expect(screen.getByLabelText('Upload cover')).toBeInTheDocument()
    expect(screen.getByText(/banners this world/i)).toBeInTheDocument()
    // No cover art, and crucially no gray placeholder image standing in for it.
    expect(container.querySelector('img')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
  })

  it('shows the thumb preview and a replace/remove pair once ready', async () => {
    vi.stubGlobal('fetch', stubApi('ready'))
    renderWithProviders(<WorldCoverCard worldId="w1" />)

    const img = await screen.findByRole('img', { name: 'World cover' })
    expect(img).toHaveAttribute('src', '/api/worlds/w1/cover/thumb?v=v-ready')
    expect(screen.getByLabelText('Replace cover')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
  })

  it('shows the processing copy while the cover is pending', async () => {
    vi.stubGlobal('fetch', stubApi('pending'))
    renderWithProviders(<WorldCoverCard worldId="w1" />)

    expect(await screen.findByText('Processing cover image…')).toBeInTheDocument()
  })

  it('surfaces a failure with retry-via-reupload when processing failed', async () => {
    vi.stubGlobal('fetch', stubApi('failed'))
    renderWithProviders(<WorldCoverCard worldId="w1" />)

    expect(await screen.findByText(/could not be processed/i)).toBeInTheDocument()
    // Re-upload IS the retry path.
    expect(screen.getByLabelText('Replace cover')).toBeInTheDocument()
  })

  it('uploads a chosen file via multipart POST and reflects the pending state', async () => {
    const fetchMock = stubApi(null, {
      'POST /api/worlds/w1/cover': () => jsonResponse(WORLD('pending')),
    })
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(<WorldCoverCard worldId="w1" />)

    const file = new File(['png-bytes'], 'cover.png', { type: 'image/png' })
    await userEvent.upload(await screen.findByLabelText('Upload cover'), file)

    await waitFor(() => expect(postCalls(fetchMock, 'POST', '/api/worlds/w1/cover')).toHaveLength(1))
    // Upload response (cover_status='pending') is seeded into the world query,
    // so the card flips to the processing state without another round-trip.
    expect(await screen.findByText('Processing cover image…')).toBeInTheDocument()
  })

  it('shows a replaced cover under another address', async () => {
    const replaced = { ...WORLD('ready'), cover_version: 'v-new' }
    const fetchMock = stubApi('ready', { 'POST /api/worlds/w1/cover': () => jsonResponse(replaced) })
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(<WorldCoverCard worldId="w1" />)

    const file = new File(['png-bytes'], 'cover.png', { type: 'image/png' })
    await userEvent.upload(await screen.findByLabelText('Replace cover'), file)
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'World cover' })).toHaveAttribute(
        'src',
        '/api/worlds/w1/cover/thumb?v=v-new',
      ),
    )
  })

  it('removes the cover via DELETE', async () => {
    const fetchMock = stubApi('ready', {
      'DELETE /api/worlds/w1/cover': () => new Response(null, { status: 204 }),
    })
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(<WorldCoverCard worldId="w1" />)

    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    await waitFor(() =>
      expect(postCalls(fetchMock, 'DELETE', '/api/worlds/w1/cover')).toHaveLength(1),
    )
  })
})
