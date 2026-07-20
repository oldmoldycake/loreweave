import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes, useParams } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import MapsPage from './MapsPage'

const WORLD = {
  id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
  role: 'owner', created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}
const MAP_BASE = {
  sort_order: 0, filename: 'a.png', content_type: 'image/png', size_bytes: 123,
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}
const OVERWORLD = { ...MAP_BASE, id: 'm1', name: 'Overworld', width: 1000, height: 500, image_status: 'ready', pin_count: 3 }
const UNDERDARK = { ...MAP_BASE, id: 'm2', name: 'Underdark', width: 800, height: 800, image_status: 'pending', pin_count: 0 }

function ViewerStub() {
  const { mapId } = useParams()
  return <p>Viewer for {mapId}</p>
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

afterEach(() => vi.unstubAllGlobals())

describe('MapsPage', () => {
  it('renders a card per map with a ready thumb, a processing badge, and pin counts', async () => {
    vi.stubGlobal('fetch', stubApi([OVERWORLD, UNDERDARK]))
    renderPage()

    const overworldThumb = await screen.findByRole('img', { name: 'Overworld' })
    expect(overworldThumb).toHaveAttribute('src', '/api/worlds/w1/maps/m1/thumb')
    expect(screen.getByText('3 pins')).toBeInTheDocument()
    expect(screen.getByText('0 pins')).toBeInTheDocument()
    expect(screen.getByText('Processing')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Underdark' })).not.toBeInTheDocument()
  })

  it('auto-forwards to the single map when the world has exactly one', async () => {
    vi.stubGlobal('fetch', stubApi([OVERWORLD]))
    renderPage()
    expect(await screen.findByText('Viewer for m1')).toBeInTheDocument()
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
})
