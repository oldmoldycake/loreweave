import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { RelationshipTypeOut } from '../../api/generated/types.gen'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import RelationshipTypesSection from './RelationshipTypesSection'

const type = (key: string, forward: string, inverse: string | null, is_builtin: boolean) => ({
  id: `rt-${key}`, key, forward_label: forward, inverse_label: inverse ?? forward,
  is_directional: inverse !== null, is_symmetric: inverse === null, is_builtin, sort_order: 0,
})

/** Two types of the app's own, and two of the world's own. `refuse` answers
 * every change with that message. */
function stubApi({ refuse = '' } = {}) {
  let types: RelationshipTypeOut[] = [
    type('born-in', 'born in', 'birthplace of', true),
    type('ally-of', 'ally of', null, true),
    type('mentor-of', 'mentor of', 'pupil of', false),
    type('bound-to', 'bound to', null, false),
  ]
  const changes: { method: string; path: string; body: unknown }[] = []
  vi.stubGlobal('fetch', async (req: Request) => {
    if (req.method === 'GET') return jsonResponse(types)
    const path = new URL(req.url).pathname
    const text = await req.text()
    changes.push({ method: req.method, path, body: text ? JSON.parse(text) : null })
    if (refuse) return jsonResponse({ detail: refuse }, 409)
    if (req.method === 'POST') {
      const sent = JSON.parse(text)
      const made = type('new', sent.forward_label, sent.inverse_label, false)
      types = [...types, made]
      return jsonResponse(made, 201)
    }
    const id = path.split('/').pop()
    if (req.method === 'DELETE') {
      types = types.filter((t) => t.id !== id)
      return new Response(null, { status: 204 })
    }
    types = types.map((t) => (t.id === id ? { ...t, ...JSON.parse(text) } : t))
    return jsonResponse(types.find((t) => t.id === id))
  })
  return changes
}

const openEditor = async (key: string) =>
  userEvent.click(
    await screen.findByRole('button', { name: `Edit relationship type ${key}` }),
  )

async function retype(label: string, text: string) {
  await userEvent.clear(screen.getByLabelText(label))
  if (text) await userEvent.type(screen.getByLabelText(label), text)
}

// By its text: the button is there all along, and only invisible at first.
const save = () => screen.getByText('Save relationship type')

afterEach(() => vi.unstubAllGlobals())

describe('RelationshipTypesSection', () => {
  it('lists built-in types with how they read from either end, but not to change', async () => {
    stubApi()
    renderWithProviders(<RelationshipTypesSection worldId="w1" />)
    const bornIn = (await screen.findByText('born in')).closest('li')!
    expect(bornIn).toHaveTextContent('born inbirthplace ofbuilt-in')
    expect(screen.getByText('ally of').closest('li')).toHaveTextContent(/^ally ofbuilt-in$/)
    expect(within(bornIn).queryByRole('button')).toBeNull()
    expect(screen.getAllByRole('button', { name: /^delete relationship type/ })).toHaveLength(2)
  })

  it('renames both ends of a type', async () => {
    const changes = stubApi()
    renderWithProviders(<RelationshipTypesSection worldId="w1" />)
    await openEditor('mentor-of')
    expect(save()).toHaveClass('invisible')
    await retype('forward label mentor-of', 'teacher of')
    expect(save()).not.toHaveClass('invisible')
    await retype('inverse label mentor-of', ' ')
    expect(save()).toBeDisabled() // neither end can go without
    await retype('inverse label mentor-of', 'student of')
    await userEvent.click(save())
    expect(await screen.findByText('Relationship type saved')).toBeInTheDocument()
    expect(await screen.findByText('teacher of')).toBeInTheDocument()
    expect(screen.getByText('student of')).toBeInTheDocument()
    expect(save()).toHaveClass('invisible')
    expect(changes).toEqual([
      {
        method: 'PATCH', path: '/api/worlds/w1/relationships/types/rt-mentor-of',
        body: { forward_label: 'teacher of', inverse_label: 'student of' },
      },
    ])
  })

  it('has one label for a type that reads the same from either end', async () => {
    const changes = stubApi()
    renderWithProviders(<RelationshipTypesSection worldId="w1" />)
    await openEditor('bound-to')
    expect(screen.queryByLabelText('inverse label bound-to')).toBeNull()
    await retype('forward label bound-to', 'sworn to')
    await userEvent.click(save())
    expect(await screen.findByText('Relationship type saved')).toBeInTheDocument()
    // The server refuses an inverse label for these.
    expect(changes.map((c) => c.body)).toEqual([{ forward_label: 'sworn to' }])
  })

  it('keeps what was typed when saving is refused', async () => {
    stubApi({ refuse: 'Not now' })
    renderWithProviders(<RelationshipTypesSection worldId="w1" />)
    await openEditor('bound-to')
    await retype('forward label bound-to', 'sworn to')
    await userEvent.click(save())
    expect(await screen.findByText('Not now')).toBeInTheDocument()
    expect(screen.getByLabelText('forward label bound-to')).toHaveValue('sworn to')
    expect(screen.queryByText('Relationship type saved')).toBeNull()
  })

  it('deletes a type, but asks first', async () => {
    const changes = stubApi()
    renderWithProviders(<RelationshipTypesSection worldId="w1" />)
    const button = { name: 'delete relationship type mentor-of' }
    await userEvent.click(await screen.findByRole('button', button))
    const title = { name: 'Delete relationship type mentor of?' }
    let dialog = await screen.findByRole('alertdialog', title)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(changes).toEqual([])

    await userEvent.click(screen.getByRole('button', button))
    dialog = await screen.findByRole('alertdialog', title)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Relationship type deleted')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', button)).toBeNull())
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(changes).toEqual([
      {
        method: 'DELETE', path: '/api/worlds/w1/relationships/types/rt-mentor-of', body: null,
      },
    ])
  })

  it('says in the dialog that a type is still in use, and only there', async () => {
    stubApi({ refuse: '3 relationships still use this type' })
    renderWithProviders(<RelationshipTypesSection worldId="w1" />)
    await userEvent.click(
      await screen.findByRole('button', { name: 'delete relationship type mentor-of' }),
    )
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await within(dialog).findByText(/^3 relationships still use/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText(/^3 relationships still use/)).toBeNull())
    expect(screen.getByText('mentor of')).toBeInTheDocument()
  })

  it('creates a type with a name for either end', async () => {
    const changes = stubApi()
    renderWithProviders(<RelationshipTypesSection worldId="w1" />)
    await screen.findByText('mentor of')
    await userEvent.type(screen.getByLabelText('New relationship type'), ' patron of ')
    await userEvent.type(screen.getByLabelText('From the other end'), 'sworn to{Enter}')
    expect(await screen.findByText('Relationship type created')).toBeInTheDocument()
    expect(await screen.findByText('patron of')).toBeInTheDocument()
    expect(screen.getByText('sworn to')).toBeInTheDocument()
    expect(screen.getByLabelText('New relationship type')).toHaveValue('')
    expect(screen.getByLabelText('From the other end')).toHaveValue('')
    expect(changes).toEqual([
      {
        method: 'POST', path: '/api/worlds/w1/relationships/types',
        body: { forward_label: 'patron of', inverse_label: 'sworn to', is_directional: true },
      },
    ])
  })

  it('creates a type that reads the same from both ends', async () => {
    const changes = stubApi()
    renderWithProviders(<RelationshipTypesSection worldId="w1" />)
    await userEvent.type(screen.getByLabelText('From the other end'), 'left over')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Reads the same from both ends' }))
    expect(screen.queryByLabelText('From the other end')).toBeNull()
    await userEvent.type(screen.getByLabelText('New relationship type'), 'neighbour of')
    await userEvent.click(screen.getByRole('button', { name: 'Create relationship type' }))
    expect((await screen.findByText('neighbour of')).closest('li')).toHaveTextContent('symmetric')
    expect(changes.map((c) => c.body)).toEqual([
      { forward_label: 'neighbour of', inverse_label: null, is_directional: false },
    ])
  })

  it('asks for what is missing in a new type', async () => {
    const changes = stubApi()
    renderWithProviders(<RelationshipTypesSection worldId="w1" />)
    const create = screen.getByRole('button', { name: 'Create relationship type' })
    await userEvent.click(create)
    expect(screen.getByText('New relationship type is required.')).toBeInTheDocument()
    expect(screen.getByText('How does it read from the other end?')).toBeInTheDocument()
    expect(screen.getByLabelText('New relationship type')).toHaveFocus()
    await userEvent.keyboard('patron of')
    expect(screen.queryByText('New relationship type is required.')).toBeNull()
    await userEvent.click(create)
    expect(screen.getByLabelText('From the other end')).toHaveFocus()
    expect(changes).toEqual([])
  })

  it('keeps what was typed when creating is refused', async () => {
    stubApi({ refuse: 'Not now' })
    renderWithProviders(<RelationshipTypesSection worldId="w1" />)
    await userEvent.type(screen.getByLabelText('New relationship type'), 'patron of')
    await userEvent.type(screen.getByLabelText('From the other end'), 'sworn to{Enter}')
    expect(await screen.findByText('Not now')).toBeInTheDocument()
    expect(screen.getByLabelText('New relationship type')).toHaveValue('patron of')
    expect(screen.getByLabelText('From the other end')).toHaveValue('sworn to')
  })

  it('says why there is no list', async () => {
    vi.stubGlobal('fetch', async () => jsonResponse({ detail: 'World not found' }, 404))
    renderWithProviders(<RelationshipTypesSection worldId="w1" />)
    expect(await screen.findByText('World not found')).toBeInTheDocument()
  })
})
