import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import MembersSection from './MembersSection'

const member = (user_id: string, display_name: string, role: string) => ({
  user_id, display_name, role,
  email: `${display_name.toLowerCase()}@example.com`,
  joined_at: '2026-07-12T12:00:00Z',
})

/** A world with Ana as its owner, Bob and Cleo. `refuse` answers every change
 * with that message. */
function stubApi({ meId = 'u1', refuse = '' } = {}) {
  let members = [
    member('u1', 'Ana', 'owner'), member('u2', 'Bob', 'viewer'), member('u3', 'Cleo', 'editor'),
  ]
  const changes: { method: string; path: string; body: unknown }[] = []
  vi.stubGlobal('fetch', async (req: Request) => {
    const path = new URL(req.url).pathname
    if (path === '/api/auth/me')
      return jsonResponse({ id: meId, email: 'me@example.com', display_name: 'Me' })
    if (req.method === 'GET') return jsonResponse(members)
    const text = await req.text()
    changes.push({ method: req.method, path, body: text ? JSON.parse(text) : null })
    if (refuse) return jsonResponse({ detail: refuse }, 409)
    const id = path.split('/').pop()
    if (req.method === 'DELETE') {
      members = members.filter((m) => m.user_id !== id)
      return new Response(null, { status: 204 })
    }
    members = members.map((m) => (m.user_id === id ? { ...m, ...JSON.parse(text) } : m))
    return jsonResponse(members.find((m) => m.user_id === id))
  })
  return changes
}

function renderSection(isOwner = true) {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/w1" element={<MembersSection worldId="w1" isOwner={isOwner} />} />
      <Route path="/" element={<p>home</p>} />
    </Routes>,
    { route: '/worlds/w1' },
  )
}

const row = async (name: string) => (await screen.findByText(name)).closest('li')!

async function chooseRole(name: string, role: string) {
  await userEvent.click(await screen.findByLabelText(`role ${name}`))
  await userEvent.click(await screen.findByRole('option', { name: role }))
}

afterEach(() => vi.unstubAllGlobals())

describe('MembersSection', () => {
  it('gives the owner controls for everyone but themselves', async () => {
    stubApi()
    renderSection()
    expect(within(await row('Ana')).getByText('owner')).toBeInTheDocument()
    expect(within(await row('Ana')).queryByRole('button')).toBeNull()
    for (const name of ['Bob', 'Cleo']) {
      const theirs = within(await row(name))
      expect(theirs.getByLabelText(`role ${name}`)).toBeInTheDocument()
      expect(theirs.getByRole('button', { name: `Make ${name} the owner` })).toBeInTheDocument()
      expect(theirs.getByRole('button', { name: `Remove ${name}` })).toBeInTheDocument()
    }
  })

  it('gives anyone else no controls but leaving, for themselves', async () => {
    stubApi({ meId: 'u3' })
    renderSection(false)
    expect(within(await row('Bob')).getByText('viewer')).toBeInTheDocument()
    expect(within(await row('Cleo')).getByText('editor')).toBeInTheDocument()
    expect(within(await row('Cleo')).getByRole('button', { name: 'Leave world' })).toBeVisible()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('changes a role', async () => {
    const changes = stubApi()
    renderSection()
    await chooseRole('Bob', 'editor')
    expect(await screen.findByText('Role updated')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('role Bob')).toHaveTextContent('editor'))
    expect(changes).toEqual([
      { method: 'PATCH', path: '/api/worlds/w1/members/u2', body: { role: 'editor' } },
    ])
  })

  it('keeps showing the old role when changing it is refused', async () => {
    stubApi({ refuse: 'Not now' })
    renderSection()
    await chooseRole('Bob', 'editor')
    expect(await screen.findByText('Not now')).toBeInTheDocument()
    expect(screen.getByLabelText('role Bob')).toHaveTextContent('viewer')
  })

  it('removes a member, but asks first', async () => {
    const changes = stubApi()
    renderSection()
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Bob' }))
    let dialog = await screen.findByRole('alertdialog', { name: 'Remove Bob?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(changes).toEqual([])

    await userEvent.click(screen.getByRole('button', { name: 'Remove Bob' }))
    dialog = await screen.findByRole('alertdialog', { name: 'Remove Bob?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('Member removed')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Bob')).toBeNull())
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByText('Cleo')).toBeInTheDocument()
    expect(changes).toEqual([
      { method: 'DELETE', path: '/api/worlds/w1/members/u2', body: null },
    ])
  })

  it('says in the dialog why a member was not removed, and only there', async () => {
    stubApi({ refuse: 'Not now' })
    renderSection()
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Bob' }))
    let dialog = await screen.findByRole('alertdialog', { name: 'Remove Bob?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    expect(await within(dialog).findByText('Not now')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText('Not now')).toBeNull())

    await userEvent.click(screen.getByRole('button', { name: 'Remove Cleo' }))
    dialog = await screen.findByRole('alertdialog', { name: 'Remove Cleo?' })
    expect(within(dialog).queryByText('Not now')).toBeNull()
  })

  it('lets a member leave, and goes home', async () => {
    const changes = stubApi({ meId: 'u2' })
    renderSection(false)
    await userEvent.click(await screen.findByRole('button', { name: 'Leave world' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave this world?' })
    expect(changes).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Leave' }))
    expect(await screen.findByText('home')).toBeInTheDocument()
    expect(changes).toEqual([
      { method: 'DELETE', path: '/api/worlds/w1/members/u2', body: null },
    ])
  })

  it('says in the dialog why a member could not leave', async () => {
    stubApi({ meId: 'u2', refuse: 'The owner cannot leave their own world' })
    renderSection(false)
    await userEvent.click(await screen.findByRole('button', { name: 'Leave world' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave this world?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Leave' }))
    expect(await within(dialog).findByText(/owner cannot leave/)).toBeInTheDocument()
    expect(screen.queryByText('home')).toBeNull()
  })

  it('says why there is no list', async () => {
    vi.stubGlobal('fetch', async () => jsonResponse({ detail: 'World not found' }, 404))
    renderSection()
    expect(await screen.findByText('World not found')).toBeInTheDocument()
  })
})
