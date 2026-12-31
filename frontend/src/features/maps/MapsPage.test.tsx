import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useQueryClient } from '@tanstack/react-query'
import { Route, Routes, useParams } from 'react-router'
import {
  getWorldMapQueryKey,
  listEntityMapFeaturesQueryKey,
  listMapFeaturesQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import type { WorldMapOut } from '../../api/generated/types.gen'
import { expectRefusedInDialog, jsonResponse, renderWithProviders } from '../../test/helpers'
import { MAP_POLL_MAX_ATTEMPTS, MAP_POLL_MS } from './mapPolling'
import MapsPage from './MapsPage'

const WORLD = {
  id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
  role: 'owner', created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}
const MAP_BASE = {
  sort_order: 0, filename: 'a.png', content_type: 'image/png', size_bytes: 123,
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}
const OVERWORLD = { ...MAP_BASE, id: 'm1', name: 'Overworld', width: 1000, height: 500, image_status: 'ready', image_version: 'v1', feature_count: 3 }
const UNDERDARK = { ...MAP_BASE, id: 'm2', name: 'Underdark', width: 800, height: 800, image_status: 'pending', image_version: 'v2', feature_count: 0 }

function ViewerStub() {
  const { mapId } = useParams()
  const known = useQueryClient().getQueryData<WorldMapOut>(
    getWorldMapQueryKey({ path: { world_id: 'w1', map_id: mapId! } }),
  )
  return (
    <p>
      Viewer for {mapId}
      {known && `, first with image ${known.image_version}`}
    </p>
  )
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/maps" element={<MapsPage />} />
      <Route path="/worlds/:worldId/maps/:mapId" element={<ViewerStub />} />
    </Routes>,
    { route: '/worlds/w1/maps' },
  )
}

function stubApi(maps: unknown[], overrides: Record<string, () => Promise<Response> | Response> = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    const method = req?.method ?? 'GET'
    for (const [pattern, handler] of Object.entries(overrides)) {
      // pattern is "METHOD /path/suffix" — url is absolute (Request always
      // normalizes it against the current origin), so match the method
      // exactly and the path as a substring rather than gluing them into one
      // string and using .includes (the origin sitting between "METHOD " and
      // "/path" defeats that — verified the hard way below).
      const spaceIndex = pattern.indexOf(' ')
      const patMethod = pattern.slice(0, spaceIndex)
      const patPath = pattern.slice(spaceIndex + 1)
      if (method === patMethod && url.includes(patPath)) return handler()
    }
    if (url.endsWith('/api/worlds/w1')) return jsonResponse(WORLD)
    if (method === 'GET' && url.endsWith('/worlds/w1/maps')) return jsonResponse(maps)
    return jsonResponse([])
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('MapsPage', () => {
  it('renders a card per map with a ready thumb, a processing badge, and pin counts', async () => {
    vi.stubGlobal('fetch', stubApi([OVERWORLD, UNDERDARK]))
    renderPage()

    const overworldThumb = await screen.findByRole('img', { name: 'Overworld' })
    expect(overworldThumb).toHaveAttribute('src', '/api/worlds/w1/maps/m1/thumb?v=v1')
    expect(screen.getByText('3 features')).toBeInTheDocument()
    expect(screen.getByText('0 features')).toBeInTheDocument()
    expect(screen.getByText('Processing')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Underdark' })).not.toBeInTheDocument()
  })

  it('keeps the list reachable with a single map so it can still be managed', async () => {
    // The list screen owns add / rename / replace-image / delete. Redirecting
    // past it at exactly one map made all four unreachable — and made the
    // failed-image viewer's "Replace the image from the maps list" link a
    // redirect loop back to the broken map.
    vi.stubGlobal('fetch', stubApi([OVERWORLD]))
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Maps' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /add map/i })).toBeInTheDocument()
    expect(screen.queryByText('Viewer for m1')).not.toBeInTheDocument()
  })

  it('adds a map via a multipart POST carrying the chosen name', async () => {
    const fetchMock = stubApi([])
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: /add map/i }))
    await userEvent.type(screen.getByLabelText('new map name'), 'Continent')
    const file = new File(['png-bytes'], 'continent.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Choose image'), file)

    let postCall: Request | undefined
    await waitFor(() => {
      postCall = fetchMock.mock.calls
        .map((c) => c[0])
        .find(
          (r): r is Request =>
            r instanceof Request && r.method === 'POST' && r.url.endsWith('/worlds/w1/maps'),
        )
      expect(postCall).toBeTruthy()
    })
    // A cloned Request's .formData() can't be parsed back in this jsdom/undici
    // test environment when a File part is present (a jsdom-vs-undici File
    // brand mismatch, confirmed via an isolated repro — plain string fields
    // round-trip fine, File fields don't) — read the raw multipart text
    // instead, which needs no File reconstruction, same rationale
    // EntityMediaSection.test.tsx sidesteps by only asserting method+URL.
    const bodyText = await postCall!.clone().text()
    expect(bodyText).toContain('Content-Disposition: form-data; name="name"')
    expect(bodyText).toContain('Continent')
    expect(bodyText).toContain('Content-Disposition: form-data; name="file";')
  })

  it('warns when a replacement image changes the aspect ratio', async () => {
    const fetchMock = stubApi([OVERWORLD, UNDERDARK], {
      'POST /api/worlds/w1/maps/m1/image': () =>
        jsonResponse({ ...OVERWORLD, width: 1000, height: 1000 }, 200),
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    // Two maps render — pick Overworld's "Replace image" (list order = data
    // order, so it's the first of the two).
    await userEvent.click((await screen.findAllByRole('button', { name: /replace image/i }))[0])
    const dialog = await screen.findByRole('dialog', { name: /replace image for overworld/i })
    const file = new File(['png-bytes'], 'new.png', { type: 'image/png' })
    await userEvent.upload(within(dialog).getByLabelText('Choose image'), file)
    expect(
      await screen.findByText('Aspect ratio changed — existing pins may have shifted'),
    ).toBeInTheDocument()
  })

  it('does not warn when a replacement image keeps the same aspect ratio', async () => {
    const fetchMock = stubApi([OVERWORLD, UNDERDARK], {
      'POST /api/worlds/w1/maps/m1/image': () =>
        jsonResponse({ ...OVERWORLD, width: 2000, height: 1000 }, 200),
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await userEvent.click((await screen.findAllByRole('button', { name: /replace image/i }))[0])
    const dialog = await screen.findByRole('dialog', { name: /replace image for overworld/i })
    const file = new File(['png-bytes'], 'new.png', { type: 'image/png' })
    await userEvent.upload(within(dialog).getByLabelText('Choose image'), file)
    expect(await screen.findByText('Image replaced')).toBeInTheDocument()
    expect(
      screen.queryByText('Aspect ratio changed — existing pins may have shifted'),
    ).not.toBeInTheDocument()
  })

  it('leads to the new image right after a replacement', async () => {
    const replaced = { ...OVERWORLD, image_status: 'pending', image_version: 'v3' }
    vi.stubGlobal(
      'fetch',
      stubApi([OVERWORLD], { 'POST /api/worlds/w1/maps/m1/image': () => jsonResponse(replaced) }),
    )
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: /replace image/i }))
    const file = new File(['png-bytes'], 'new.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Choose image'), file)
    await screen.findByText('Image replaced')
    await userEvent.click(screen.getByRole('button', { name: 'Overworld' }))
    expect(await screen.findByText('Viewer for m1, first with image v3')).toBeInTheDocument()
  })

  it('loads an image once it is ready, and the others no second time', async () => {
    let maps = [OVERWORLD, UNDERDARK]
    vi.stubGlobal(
      'fetch',
      stubApi([], { 'GET /api/worlds/w1/maps': () => jsonResponse(maps) }),
    )
    vi.useFakeTimers()
    renderPage()
    const poll = () => act(() => vi.advanceTimersByTimeAsync(MAP_POLL_MS))
    await act(() => vi.advanceTimersByTimeAsync(0))
    const overworld = screen.getByRole('img', { name: 'Overworld' })
    // Setting the same address again would show in here as well.
    const changes = vi.fn()
    new MutationObserver(changes).observe(overworld, { attributes: true })

    await poll()
    expect(screen.queryByRole('img', { name: 'Underdark' })).not.toBeInTheDocument()
    maps = [OVERWORLD, { ...UNDERDARK, image_status: 'ready', image_version: 'v3' }]
    await poll()
    expect(screen.getByRole('img', { name: 'Underdark' })).toHaveAttribute(
      'src',
      '/api/worlds/w1/maps/m2/thumb?v=v3',
    )
    expect(screen.getByRole('img', { name: 'Overworld' })).toBe(overworld)
    expect(changes).not.toHaveBeenCalled()
  })

  it('shows the empty state with an add-map hint when the world has no maps', async () => {
    vi.stubGlobal('fetch', stubApi([]))
    renderPage()
    expect(
      await screen.findByText(/Wonderdraft\/Inkarnate PNG exports work great/i),
    ).toBeInTheDocument()
  })

  it('hides editor actions from viewers', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : null
      const url = String(req ? req.url : input)
      if (url.endsWith('/api/worlds/w1')) return jsonResponse({ ...WORLD, role: 'viewer' })
      if (url.endsWith('/worlds/w1/maps')) return jsonResponse([OVERWORLD, UNDERDARK])
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByRole('img', { name: 'Overworld' })
    expect(screen.queryByRole('button', { name: /add map/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /rename/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument()
  })

  it('gives up polling a still-pending map after the attempt cap and shows a reload hint', async () => {
    const fetchMock = stubApi([OVERWORLD, UNDERDARK])
    vi.stubGlobal('fetch', fetchMock)
    // Fake timers from before mount, never touched by real time again until
    // afterEach — the FIRST refetchInterval reschedule is a side effect of
    // the initial fetch settling, so installing fake timers only after an
    // initial `findByText` would leave that first reschedule as a real,
    // unadvanceable setTimeout.
    vi.useFakeTimers()
    renderPage()

    // The initial fetch itself isn't timer-gated — flush its promise chain
    // and the resulting render (findByText's own polling uses setInterval,
    // which would be faked too, so it can't be used here).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText('Processing')).toBeInTheDocument()

    const listCallCount = () =>
      fetchMock.mock.calls.filter((c) => {
        const req = c[0]
        const url = req instanceof Request ? req.url : String(req)
        const method = req instanceof Request ? req.method : 'GET'
        return method === 'GET' && url.endsWith('/worlds/w1/maps')
      }).length

    // UNDERDARK's image_status never flips off 'pending' — advance well past
    // MAP_POLL_MAX_ATTEMPTS worth of 2s polls so the shared cap kicks in.
    // One poll per `act()` call, not one giant advance: collapsing all ~95
    // rounds into a single advance trips React's nested-update-depth guard,
    // since fake-timer ticks never yield back to a real event-loop turn.
    for (let i = 0; i < MAP_POLL_MAX_ATTEMPTS + 5; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(MAP_POLL_MS)
      })
    }

    expect(screen.getByText('Still processing. Reload to check again.')).toBeInTheDocument()
    const settledCount = listCallCount()

    // No further polling once given up — the interval callback keeps
    // returning false, so advancing more time adds no more requests.
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(MAP_POLL_MS)
      })
    }
    expect(listCallCount()).toBe(settledCount)
  })

  it('clears the add-map mutation error on close and reopen', async () => {
    const fetchMock = stubApi([], {
      'POST /api/worlds/w1/maps': () => jsonResponse({ detail: 'A map named this already exists' }, 409),
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: /add map/i }))
    await userEvent.type(screen.getByLabelText('new map name'), 'Continent')
    const file = new File(['png-bytes'], 'continent.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Choose image'), file)

    expect(await screen.findByText('A map named this already exists')).toBeInTheDocument()

    // AddMapDialog has no explicit Cancel button — only Esc/backdrop close it.
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByLabelText('new map name')).not.toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: /add map/i }))
    expect(await screen.findByLabelText('new map name')).toHaveValue('')
    expect(screen.queryByText('A map named this already exists')).not.toBeInTheDocument()
  })

  it('says before a deletion what goes with the map', async () => {
    vi.stubGlobal('fetch', stubApi([OVERWORLD]))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))

    expect(await screen.findByRole('alertdialog', { name: 'Delete Overworld?' })).toHaveTextContent(
      'Everything drawn on it goes too, and so do pins and shapes on other maps that only lead here. This cannot be undone.',
    )
  })

  it('forgets what it knew about shapes once a map is deleted', async () => {
    vi.stubGlobal('fetch', stubApi([OVERWORLD, UNDERDARK], {
      'DELETE /api/worlds/w1/maps/m2': () => new Response(null, { status: 204 }),
    }))
    const path = { world_id: 'w1' }
    const onAnotherMap = listMapFeaturesQueryKey({ path: { ...path, map_id: 'm1' } })
    const ofAnEntity = listEntityMapFeaturesQueryKey({ path: { ...path, entity_id: 'e1' } })
    const deletedMap = getWorldMapQueryKey({ path: { ...path, map_id: 'm2' } })
    let client!: ReturnType<typeof useQueryClient>
    // As left behind by the pages visited before this one.
    function Visited() {
      client = useQueryClient()
      useState(() => {
        for (const key of [onAnotherMap, ofAnEntity]) client.setQueryData<unknown>(key, [])
        client.setQueryData<unknown>(deletedMap, UNDERDARK)
      })
      return <MapsPage />
    }
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/maps" element={<Visited />} />
      </Routes>,
      { route: '/worlds/w1/maps' },
    )

    await userEvent.click((await screen.findAllByRole('button', { name: 'Delete' }))[1])
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText('Map deleted')).toBeInTheDocument()
    for (const key of [onAnotherMap, ofAnEntity, deletedMap]) {
      expect(client.getQueryState(key)).toBeUndefined()
    }
  })

  it('says in the dialog why a map cannot be deleted', async () => {
    vi.stubGlobal('fetch', stubApi([OVERWORLD], {
      'DELETE /api/worlds/w1/maps/m1': () => jsonResponse({ detail: 'Not this one' }, 409),
    }))
    renderPage()
    await expectRefusedInDialog(
      async () => userEvent.click(await screen.findByRole('button', { name: 'Delete' })),
      'Delete', 'Not this one',
    )
  })

  it('clears the rename mutation error on cancel and reopen', async () => {
    const fetchMock = stubApi([OVERWORLD], {
      'PATCH /api/worlds/w1/maps/m1': () => jsonResponse({ detail: 'Could not rename map' }, 409),
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: /rename/i }))
    const nameInput = await screen.findByLabelText('map name')
    await userEvent.clear(nameInput)
    await userEvent.type(nameInput, 'New Name')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))

    expect(await screen.findByText('Could not rename map')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(screen.queryByLabelText('map name')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /rename/i }))
    expect(await screen.findByLabelText('map name')).toHaveValue('Overworld')
    expect(screen.queryByText('Could not rename map')).not.toBeInTheDocument()
  })

  it('clears the replace-image mutation error on close and reopen', async () => {
    const fetchMock = stubApi([OVERWORLD], {
      'POST /api/worlds/w1/maps/m1/image': () => jsonResponse({ detail: 'Could not replace image' }, 422),
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: /replace image/i }))
    const dialog = await screen.findByRole('dialog', { name: /replace image for overworld/i })
    const file = new File(['png-bytes'], 'new.png', { type: 'image/png' })
    await userEvent.upload(within(dialog).getByLabelText('Choose image'), file)

    expect(await screen.findByText('Could not replace image')).toBeInTheDocument()

    // ReplaceImageDialog has no explicit Cancel button either — Esc closes it.
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /replace image for overworld/i })).not.toBeInTheDocument(),
    )

    await userEvent.click(screen.getByRole('button', { name: /replace image/i }))
    expect(
      await screen.findByRole('dialog', { name: /replace image for overworld/i }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Could not replace image')).not.toBeInTheDocument()
  })
})
