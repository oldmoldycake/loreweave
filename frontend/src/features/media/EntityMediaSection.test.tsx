import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expectRefusedInDialog, jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityMediaSection from './EntityMediaSection'

const BASE = {
  entity_id: 'e1', sort_order: 0, filename: 'x.png',
  content_type: 'image/png', size_bytes: 123,
  created_at: '2026-07-12T12:00:00Z',
}
const READY = { ...BASE, id: 'm1', media_role: 'gallery', thumb_status: 'ready' }
const PENDING = { ...BASE, id: 'm2', media_role: 'gallery', thumb_status: 'pending' }
const MAP = { ...BASE, id: 'm3', media_role: 'map', thumb_status: 'ready', filename: 'map.png' }

function stubApi(items: unknown[], overrides: Record<string, () => Response> = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    for (const [route, handler] of Object.entries(overrides)) {
      const [method, path] = route.split(' ')
      if (req?.method === method && url.includes(path)) return handler()
    }
    if (req?.method === 'POST' && url.endsWith('/media'))
      return jsonResponse({ ...READY, id: 'm-new', thumb_status: 'pending' }, 201)
    if (req?.method === 'DELETE') return new Response(null, { status: 204 })
    if (url.includes('/entities/e1/media')) return jsonResponse(items)
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

function renderSection(canEdit = true) {
  return renderWithProviders(
    <EntityMediaSection worldId="w1" entityId="e1" canEdit={canEdit} />,
  )
}

describe('EntityMediaSection', () => {
  it('renders ready thumbs, a pending placeholder, and a wide map card', async () => {
    vi.stubGlobal('fetch', stubApi([READY, PENDING, MAP]))
    renderSection()
    const thumb = await screen.findByRole('img', { name: 'x.png' })
    expect(thumb).toHaveAttribute('src', '/api/worlds/w1/media/m1/thumb')
    expect(screen.getByText(/processing/i)).toBeInTheDocument()
    const full = screen.getByRole('link', { name: /open x.png full size/i })
    expect(full).toHaveAttribute('href', '/api/worlds/w1/media/m1/file')
    expect(full).toHaveAttribute('target', '_blank')
    const map = screen.getByRole('img', { name: 'map.png' })
    expect(map).toHaveAttribute('src', '/api/worlds/w1/media/m3/file')
  })

  it('uploads the chosen file with the selected role', async () => {
    const fetchMock = stubApi([])
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await userEvent.click(await screen.findByRole('button', { name: /add image/i }))
    await userEvent.click(screen.getByLabelText('Upload as'))
    await userEvent.click(await screen.findByRole('option', { name: 'portrait' }))
    const file = new File(['png-bytes'], 'hero.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Upload image'), file)
    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'POST' &&
          c[0].url.includes('/entities/e1/media'),
      ),
    ).toBe(true)
  })

  it.each([true, false])('says once why an upload was refused (page still open: %s)', async (open) => {
    let refuse!: () => void
    const answer = new Promise<Response>((resolve) => {
      refuse = () => resolve(jsonResponse({ detail: 'File is not a valid image' }, 422))
    })
    const api = stubApi([])
    vi.stubGlobal('fetch', async (req: Request) => (req.method === 'POST' ? answer : api(req)))
    const { rerender } = renderSection()
    await userEvent.click(await screen.findByRole('button', { name: /add image/i }))
    const file = new File(['png-bytes'], 'hero.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Upload image'), file)
    await screen.findByText('Uploading…')
    if (!open) rerender(<p>another page</p>)

    refuse()
    expect(await screen.findAllByText(/File is not a valid image/)).toHaveLength(1)
    expect(screen.queryAllByText('Could not upload hero.png: File is not a valid image')).toHaveLength(
      open ? 0 : 1,
    )
  })

  it('deletes on request', async () => {
    const fetchMock = stubApi([READY])
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await userEvent.click(
      await screen.findByRole('button', { name: 'actions for x.png' }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('alertdialog', { name: /Delete x\.png\?/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          (c) => c[0] instanceof Request && c[0].method === 'DELETE' &&
            c[0].url.includes('/media/m1'),
        ),
      ).toBe(true),
    )
  })

  it('says in the dialog why a file cannot be deleted', async () => {
    vi.stubGlobal('fetch', stubApi([READY], {
      'DELETE /media/m1': () => jsonResponse({ detail: 'Not this one' }, 409),
    }))
    renderSection()
    await expectRefusedInDialog(async () => {
      await userEvent.click(await screen.findByRole('button', { name: 'actions for x.png' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    }, 'Delete', 'Not this one')
  })

  it('moves an item later, swapping sort_order with the next item', async () => {
    const a = { ...BASE, id: 'm-a', filename: 'a.png', media_role: 'gallery', thumb_status: 'ready', sort_order: 0 }
    const b = { ...BASE, id: 'm-b', filename: 'b.png', media_role: 'gallery', thumb_status: 'ready', sort_order: 1 }
    const fetchMock = stubApi([a, b])
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await screen.findByRole('img', { name: 'a.png' })
    await userEvent.click(screen.getByRole('button', { name: 'actions for a.png' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move later' }))
    const patches = fetchMock.mock.calls
      .map((c) => c[0])
      .filter((r): r is Request => r instanceof Request && r.method === 'PATCH')
    expect(patches).toHaveLength(2)
    expect(patches[0].url).toContain('/media/m-a')
    expect(patches[1].url).toContain('/media/m-b')
    expect(await patches[0].clone().json()).toEqual({ sort_order: 1 })
    expect(await patches[1].clone().json()).toEqual({ sort_order: 0 })
  })

  it('surfaces an error when the first half of a reorder swap fails', async () => {
    // Both PATCHes previously flew concurrently through one mutation object, so
    // isError reflected only the last to settle — a failed first write left the
    // pair sharing a sort_order with no error shown.
    const a = { ...BASE, id: 'm-a', filename: 'a.png', media_role: 'gallery', thumb_status: 'ready', sort_order: 0 }
    const b = { ...BASE, id: 'm-b', filename: 'b.png', media_role: 'gallery', thumb_status: 'ready', sort_order: 1 }
    let patchCount = 0
    const fetchMock = stubApi([a, b], {
      'PATCH /media/': () => {
        patchCount += 1
        return patchCount === 1
          ? jsonResponse({ detail: 'Nope' }, 500)
          : jsonResponse({})
      },
    })
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await screen.findByRole('img', { name: 'a.png' })
    await userEvent.click(screen.getByRole('button', { name: 'actions for b.png' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move earlier' }))

    expect(await screen.findByText(/nope/i)).toBeInTheDocument()
    // The second write must not have gone out after the first failed.
    expect(patchCount).toBe(1)
  })

  it('re-fetches media after a role change', async () => {
    // The role radio (in the kebab menu) shares the same `patch` mutation as
    // the reorder swap. Dropping patch's mutation-level onSuccess (to fix the
    // swap) must not silently drop invalidation for this other caller too.
    const a = { ...BASE, id: 'm-a', filename: 'a.png', media_role: 'gallery', thumb_status: 'ready', sort_order: 0 }
    const fetchMock = stubApi([a], { 'PATCH /media/': () => jsonResponse({}) })
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await screen.findByRole('img', { name: 'a.png' })
    const getCount = () =>
      fetchMock.mock.calls.filter(
        (c) =>
          c[0] instanceof Request &&
          c[0].method === 'GET' &&
          c[0].url.includes('/entities/e1/media'),
      ).length
    const before = getCount()

    await userEvent.click(screen.getByRole('button', { name: 'actions for a.png' }))
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: 'portrait' }),
    )

    await waitFor(() => expect(getCount()).toBeGreaterThan(before))
  })

  it('offers no write controls to viewers', async () => {
    vi.stubGlobal('fetch', stubApi([READY]))
    renderSection(false)
    await screen.findByRole('img', { name: 'x.png' })
    expect(screen.queryByLabelText('Upload image')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /actions for/i }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /delete/i }),
    ).not.toBeInTheDocument()
  })

  it('shows the public-page fallback copy to viewers when there is no media', async () => {
    vi.stubGlobal('fetch', stubApi([]))
    renderSection(false)
    expect(await screen.findByText('No media to show.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /add image/i })).not.toBeInTheDocument()
  })

  it('does not show the viewer fallback copy to editors, even when empty', async () => {
    vi.stubGlobal('fetch', stubApi([]))
    renderSection()
    await screen.findByRole('button', { name: /add image/i })
    expect(screen.queryByText(/no media to show/i)).not.toBeInTheDocument()
  })

  it('nudges editors with an empty state that yields to the open upload form', async () => {
    vi.stubGlobal('fetch', stubApi([]))
    renderSection()
    // Editors see an actionable empty state, not the viewer fallback copy.
    expect(await screen.findByText(/no media yet/i)).toBeInTheDocument()
    // Opening the upload form must replace the empty state, never sit beside it.
    await userEvent.click(screen.getByRole('button', { name: /add image/i }))
    expect(screen.getByLabelText('Upload image')).toBeInTheDocument()
    expect(screen.queryByText(/no media yet/i)).not.toBeInTheDocument()
  })
})
