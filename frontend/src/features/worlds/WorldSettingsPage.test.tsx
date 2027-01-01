import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { stubCanvas } from '../../test/canvas'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { weave } from '../cloth/weave'
import WorldSettingsPage from './WorldSettingsPage'

vi.mock('../cloth/weave', async (original) => {
  const real = await original<typeof import('../cloth/weave')>()
  return { ...real, weave: vi.fn(real.weave) }
})

const MEMBERS = [
  { user_id: 'u1', email: 'ana@example.com', display_name: 'Ana',
    role: 'owner', joined_at: '2026-07-12T12:00:00Z' },
  { user_id: 'u2', email: 'bob@example.com', display_name: 'Bob',
    role: 'viewer', joined_at: '2026-07-12T12:00:00Z' },
]
const CREATED = {
  id: 'i1', email: 'eve@example.com', role: 'editor',
  expires_at: '2026-07-19T12:00:00Z', created_at: '2026-07-12T12:00:00Z',
  token: 'tok-once', join_url: 'http://localhost:5173/join#tok-once',
  email_sent: false,
}
const INVITATIONS = [
  { id: 'i2', email: 'live@example.com', role: 'viewer',
    expires_at: '2026-07-19T12:00:00Z', created_at: '2026-07-12T12:00:00Z' },
  { id: 'i3', email: 'old@example.com', role: 'viewer',
    expires_at: '2020-01-01T00:00:00Z', created_at: '2019-12-25T12:00:00Z' },
]

function stubApi({
  role = 'owner',
  meId = 'u1',
  published = false,
  entities = 0,
  members = MEMBERS,
  overviewFails = false,
  // What the server says to a change of the world.
  patch = (world: object, body: object): Response | Promise<Response> =>
    jsonResponse({ ...world, ...body }),
  transfer = (world: object) => jsonResponse({ ...world, owner_id: 'u2', role: 'editor' }),
} = {}) {
  const world = {
    id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
    mood: 'ember', entity_count: entities,
    published, role, created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
  }
  // As a server does, so that what's asked afterwards shows what was stored.
  let stored: object = world
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (url.endsWith('/api/auth/me'))
      return jsonResponse({ id: meId, email: 'x@example.com', display_name: 'Me' })
    if (req?.method === 'PATCH' && url.endsWith('/api/worlds/w1')) {
      const answer = await patch(stored, await req.clone().json())
      if (answer.ok) stored = await answer.clone().json()
      return answer
    }
    if (req?.method === 'POST' && url.endsWith('/api/worlds/w1/transfer'))
      return transfer(world)
    if (url.endsWith('/api/worlds/w1')) return jsonResponse(stored)
    if (url.includes('/graph/overview')) {
      if (overviewFails) return jsonResponse({ detail: 'broken' }, 500)
      const nodes = Array.from({ length: entities }, (_, i) => ({
        id: `e${i}`, name: `Entity ${i}`, entity_type_id: 't1',
      }))
      return jsonResponse({
        nodes,
        edges: entities ? [{ source: 'e0', target: `e${entities - 1}` }, { source: 'e0', target: 'e1' }] : [],
        mentions: [],
        truncated: false,
      })
    }
    if (url.includes('/entities/types'))
      return jsonResponse([{ id: 't1', key: 'place', name: 'Place', color: '#10b981' }])
    if (req?.method === 'POST' && url.endsWith('/invitations'))
      return jsonResponse(CREATED, 201)
    if (url.includes('/invitations')) return jsonResponse(INVITATIONS)
    if (req?.method === 'PATCH' && url.includes('/members/u2'))
      return jsonResponse({ ...MEMBERS[1], role: 'editor' })
    if (req?.method === 'DELETE') return new Response(null, { status: 204 })
    if (url.includes('/members')) return jsonResponse(members)
    if (url.includes('/entities'))
      return jsonResponse({ items: [], total: 0, limit: 200, offset: 0 })
    return jsonResponse([])
  })
}

afterEach(() => {
  // First, while what the swatches draw with is still there.
  cleanup()
  vi.unstubAllGlobals()
  vi.mocked(weave).mockClear()
  delete document.documentElement.dataset.theme
})

const moodGroup = () => screen.findByRole('group', { name: 'Mood' })
const moodButton = (group: HTMLElement, name: string) =>
  within(group).getByRole('button', { name })
const patches = (fetchMock: ReturnType<typeof stubApi>) =>
  Promise.all(
    fetchMock.mock.calls
      .map((c) => c[0] as Request)
      .filter((r) => r.method === 'PATCH')
      .map((r) => r.clone().json()),
  )

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/settings" element={<WorldSettingsPage />} />
      <Route path="/" element={<p>home</p>} />
    </Routes>,
    { route: '/worlds/w1/settings' },
  )
}

describe('WorldSettingsPage', () => {
  it('lets only the owner export the world', async () => {
    vi.stubGlobal('fetch', stubApi())
    const { unmount } = renderPage()
    const link = await screen.findByRole('link', { name: 'Export this world' })
    expect(link).toHaveAttribute('href', '/api/worlds/w1/export')
    expect(link).toHaveAttribute('download')
    unmount()

    vi.stubGlobal('fetch', stubApi({ role: 'editor' }))
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Aria — settings' })).toBeInTheDocument()
    expect(await screen.findByText('Ana')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Export this world' })).not.toBeInTheDocument()
  })

  it('shows a recovery link when the world fails to load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'World not found' }, 404)),
    )
    renderPage()
    expect(await screen.findByText('World not found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to your worlds' })).toHaveAttribute('href', '/')
  })

  it('lists members with an owner badge and role controls', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Aria — settings' })).toBeInTheDocument()
    expect(await screen.findByText('Ana')).toBeInTheDocument()
    expect(screen.getByText(/owner/)).toBeInTheDocument()
    expect(screen.getByLabelText('role Bob')).toHaveTextContent('viewer')
  })

  it('changes a member role via PATCH', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await userEvent.click(await screen.findByLabelText('role Bob'))
    await userEvent.click(await screen.findByRole('option', { name: 'editor' }))
    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'PATCH' &&
          c[0].url.includes('/members/u2'),
      ),
    ).toBe(true)
  })

  it('creates an invitation and shows the once-only link', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await userEvent.type(await screen.findByLabelText('Invite by email'), 'eve@example.com')
    await userEvent.click(screen.getByRole('button', { name: /create invitation/i }))
    expect(await screen.findByText(/shown only once/i)).toBeInTheDocument()
    expect(screen.getByLabelText('join link')).toHaveValue(CREATED.join_url)
    expect(screen.getByText(/not configured — share this link/i)).toBeInTheDocument()
  })

  it('looks again which invitations are open after a lower role or a removal', async () => {
    // Both withdraw the ones that could undo them.
    const [ana, bob] = MEMBERS
    const fetchMock = stubApi({ members: [ana, { ...bob, role: 'editor' }] })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText('old@example.com')
    const asked = () =>
      fetchMock.mock.calls.filter((c) => (c[0] as Request).url.endsWith('/invitations')).length
    expect(asked()).toBe(1)
    await userEvent.click(screen.getByLabelText('role Bob'))
    await userEvent.click(await screen.findByRole('option', { name: 'viewer' }))
    await waitFor(() => expect(asked()).toBe(2))
    await userEvent.click(screen.getByRole('button', { name: 'Remove Bob' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Bob?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(asked()).toBe(3))
  })

  it('offers Leave world to a non-owner and navigates home', async () => {
    vi.stubGlobal('fetch', stubApi({ role: 'viewer', meId: 'u2' }))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: /leave world/i }))
    const dialog = await screen.findByRole('alertdialog', { name: /Leave this world\?/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Leave' }))
    expect(await screen.findByText('home')).toBeInTheDocument()
    // No invitations section for non-owners.
    expect(screen.queryByText('Invitations')).not.toBeInTheDocument()
  })

  it('mounts the public sharing card for an owner, reflecting the unpublished state', async () => {
    vi.stubGlobal('fetch', stubApi({ published: false }))
    renderPage()
    expect(await screen.findByText('Public sharing')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /published/i })).not.toBeChecked()
  })

  it('does not mount the public sharing card for a non-owner', async () => {
    vi.stubGlobal('fetch', stubApi({ role: 'viewer', meId: 'u2' }))
    renderPage()
    await screen.findByText('Aria — settings')
    expect(screen.queryByText('Public sharing')).not.toBeInTheDocument()
  })

  it('dims expired invitations and labels them expired', async () => {
    // reuse the file's owner-view render; the stub list now contains one
    // live and one expired invitation
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    const row = (await screen.findByText('old@example.com')).closest('li')!
    expect(row).toHaveTextContent(/expired/)
    expect(row).toHaveAttribute('data-expired', 'true')
  })

  it('mounts the calendars section', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByText('Calendars')).toBeInTheDocument()
  })

  it('mounts the cover card for an editor', async () => {
    vi.stubGlobal('fetch', stubApi({ role: 'editor', meId: 'u2' }))
    renderPage()
    expect(await screen.findByText('Cover image')).toBeInTheDocument()
    expect(screen.getByLabelText('Upload cover')).toBeInTheDocument()
  })

  it('does not mount the cover card for a viewer', async () => {
    vi.stubGlobal('fetch', stubApi({ role: 'viewer', meId: 'u2' }))
    renderPage()
    await screen.findByText('Aria — settings')
    expect(screen.queryByText('Cover image')).not.toBeInTheDocument()
  })

  it('saves only what changed in the name and description', async () => {
    const fetchMock = stubApi({ role: 'editor', published: true })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    const name = await screen.findByLabelText('Name')
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    expect(screen.getByText(/public link stays the same/)).toBeInTheDocument()
    await userEvent.clear(name)
    await userEvent.click(save)
    expect(screen.getByText('Name is required.')).toBeInTheDocument()
    await userEvent.type(name, 'Beleriand ')
    await userEvent.click(save)
    expect(
      await screen.findByRole('heading', { name: 'Beleriand — settings' }),
    ).toBeInTheDocument()
    expect(save).toBeDisabled()
    const patches = fetchMock.mock.calls.map((c) => c[0] as Request).filter((r) => r.method === 'PATCH')
    expect(await Promise.all(patches.map((r) => r.json()))).toEqual([{ name: 'Beleriand' }])
  })

  it('deletes the world once its name is typed', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete this world' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Aria?' })
    const confirm = within(dialog).getByRole('button', { name: 'Delete world' })
    await userEvent.type(within(dialog).getByLabelText(/to confirm/), 'aria')
    expect(confirm).toBeDisabled()
    await userEvent.clear(within(dialog).getByLabelText(/to confirm/))
    await userEvent.type(within(dialog).getByLabelText(/to confirm/), 'Aria')
    await userEvent.click(confirm)
    expect(await screen.findByText('home')).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(
        (c) => c[0].method === 'DELETE' && c[0].url.endsWith('/api/worlds/w1'),
      ),
    ).toBe(true)
  })

  it('hides what a role may not do', async () => {
    vi.stubGlobal('fetch', stubApi({ role: 'editor', meId: 'u2' }))
    const { unmount } = renderPage()
    expect(await screen.findByLabelText('Name')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete this world' })).toBeNull()
    unmount()
    vi.stubGlobal('fetch', stubApi({ role: 'viewer', meId: 'u2' }))
    renderPage()
    await screen.findByRole('heading', { name: 'Aria — settings' })
    expect(screen.queryByLabelText('Name')).toBeNull()
  })

  it('makes another member the owner', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Make Bob the owner' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Make Bob the owner?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make owner' }))
    expect(await screen.findByText('Bob is now the owner')).toBeInTheDocument()
    // What's left is an editor's settings page.
    expect(await screen.findByLabelText('Name')).toBeInTheDocument()
    expect(screen.queryByText('Delete this world')).toBeNull()
    expect(screen.queryByLabelText('Remove Bob')).toBeNull()
    const sent = fetchMock.mock.calls
      .map((c) => c[0] as Request)
      .find((r) => r.url.endsWith('/transfer'))
    expect(await sent?.json()).toEqual({ user_id: 'u2' })
  })

  it('shows why the owner could not be changed', async () => {
    vi.stubGlobal(
      'fetch',
      stubApi({ transfer: () => jsonResponse({ detail: 'Member not found' }, 404) }),
    )
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Make Bob the owner' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Make Bob the owner?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make owner' }))
    expect(await within(dialog).findByText('Member not found')).toBeInTheDocument()
    expect(screen.getByText('Delete this world')).toBeInTheDocument()
  })

  it('changes the mood for editors as soon as they pick one', async () => {
    const fetchMock = stubApi({ role: 'editor' })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    const group = await moodGroup()
    expect(moodButton(group, 'Ember')).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(moodButton(group, 'Deep sea'))
    await waitFor(() =>
      expect(moodButton(group, 'Deep sea')).toHaveAttribute('aria-pressed', 'true'),
    )
    expect(moodButton(group, 'Ember')).toHaveAttribute('aria-pressed', 'false')
    expect(await patches(fetchMock)).toEqual([{ mood: 'sea' }])
  })

  it('sends a second pick only after the first is answered', async () => {
    const answers: (() => void)[] = []
    const fetchMock = stubApi({
      patch: (world, body) =>
        new Promise((resolve) =>
          answers.push(() => resolve(jsonResponse({ ...world, ...body }))),
        ),
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    const group = await moodGroup()
    await userEvent.click(moodButton(group, 'Deep sea'))
    // Back to the mood still stored, which has to be asked for as well.
    await userEvent.click(moodButton(group, 'Ember'))
    expect(await patches(fetchMock)).toEqual([{ mood: 'sea' }])
    // Nothing changes before the server has answered.
    expect(moodButton(group, 'Ember')).toHaveAttribute('aria-pressed', 'true')
    answers[0]()
    await waitFor(() => expect(answers).toHaveLength(2))
    expect(await patches(fetchMock)).toEqual([{ mood: 'sea' }, { mood: 'ember' }])
    answers[1]()
    await waitFor(() =>
      expect(moodButton(group, 'Ember')).toHaveAttribute('aria-pressed', 'true'),
    )
  })

  it('asks for nothing when the pressed mood is clicked again', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await userEvent.click(moodButton(await moodGroup(), 'Ember'))
    expect(await patches(fetchMock)).toEqual([])
  })

  it('keeps the old mood and says why when it could not be changed', async () => {
    vi.stubGlobal(
      'fetch',
      stubApi({ patch: () => jsonResponse({ detail: 'Editors only' }, 403) }),
    )
    renderPage()
    const group = await moodGroup()
    await userEvent.click(moodButton(group, 'Starlight'))
    expect(await screen.findByText('Editors only')).toBeInTheDocument()
    expect(moodButton(group, 'Ember')).toHaveAttribute('aria-pressed', 'true')
    expect(moodButton(group, 'Starlight')).toHaveAttribute('aria-pressed', 'false')
  })

  it('does not offer moods to viewers', async () => {
    vi.stubGlobal('fetch', stubApi({ role: 'viewer', meId: 'u2' }))
    renderPage()
    await screen.findByText('Ana')
    expect(screen.queryByRole('group', { name: 'Mood' })).not.toBeInTheDocument()
  })

  it("weaves each mood's swatch from at most ten of the world's entities", async () => {
    const { draws } = stubCanvas({ width: 180, height: 84 })
    vi.stubGlobal('fetch', stubApi({ entities: 30 }))
    renderPage()
    await moodGroup()
    await waitFor(() => expect(draws()).toBe(4))
    const woven = vi.mocked(weave).mock.calls.map(([o]) => o)
    expect(woven.map((o) => o.mood)).toEqual(['ember', 'sea', 'star', 'parchment'])
    expect(woven[0].night).toBe(false)
    // The link to the thirtieth entity goes with its thread.
    expect(woven[0].world.threads).toHaveLength(10)
    expect(woven[0].world.links).toEqual([[0, 1]])
    // Drawn small from a picture four times the size, so that all of it shows.
    expect(woven[0]).toMatchObject({ width: 720, height: 336 })

    document.documentElement.dataset.theme = 'dark'
    await waitFor(() => expect(draws()).toBe(8))
    expect(vi.mocked(weave).mock.lastCall![0].night).toBe(true)
  })

  it('weaves a sky for a world with nothing in it yet', async () => {
    const { draws } = stubCanvas({ width: 180, height: 84 })
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await moodGroup()
    await waitFor(() => expect(draws()).toBe(4))
  })

  it('leaves the swatches plain when the entities cannot be loaded', async () => {
    const { draws } = stubCanvas({ width: 180, height: 84 })
    const fetchMock = stubApi({ entities: 3, overviewFails: true })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    const group = await moodGroup()
    await userEvent.click(moodButton(group, 'Parchment'))
    await waitFor(() =>
      expect(moodButton(group, 'Parchment')).toHaveAttribute('aria-pressed', 'true'),
    )
    expect(draws()).toBe(0)
  })
})
