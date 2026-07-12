import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import TypeManagerPage from './TypeManagerPage'

const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#6366f1',
    is_builtin: true, sort_order: 0 },
  { id: 't-deity', key: 'deity', name: 'Deity', icon: 'crown', color: '#facc15',
    is_builtin: false, sort_order: 8 },
]
const RTYPES = [
  { id: 'rt-born', key: 'born-in', forward_label: 'born in', inverse_label: 'birthplace of',
    is_directional: true, is_symmetric: false, is_builtin: true, sort_order: 3 },
  { id: 'rt-rival', key: 'rival-of', forward_label: 'rival of', inverse_label: 'rival of',
    is_directional: false, is_symmetric: true, is_builtin: false, sort_order: 10 },
]

function stubApi({ deleteStatus = 204 } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (url.endsWith('/api/worlds/w1'))
      return jsonResponse({
        id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
        role: 'owner', created_at: '2026-07-12T12:00:00Z',
        updated_at: '2026-07-12T12:00:00Z',
      })
    if (req?.method === 'POST' && url.includes('/duplicate'))
      return jsonResponse({ ...TYPES[1], id: 't-copy', name: 'Deity (copy)' }, 201)
    if (req?.method === 'POST')
      return jsonResponse({ ...TYPES[1], id: 't-new', name: 'Spirit', key: 'spirit' }, 201)
    if (req?.method === 'PATCH' && url.includes('/relationships/types/'))
      return jsonResponse({ ...RTYPES[1], forward_label: 'nemesis of' })
    if (req?.method === 'PATCH') return jsonResponse({ ...TYPES[0], name: 'Character' })
    if (req?.method === 'DELETE')
      return deleteStatus === 204
        ? new Response(null, { status: 204 })
        : jsonResponse({ detail: '3 entities still use this type' }, deleteStatus)
    if (url.includes('/fields')) return jsonResponse([])
    if (url.includes('/relationships/types')) return jsonResponse(RTYPES)
    if (url.includes('/entities/types')) return jsonResponse(TYPES)
    return jsonResponse([])
  })
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/types" element={<TypeManagerPage />} />
    </Routes>,
    { route: '/worlds/w1/types' },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('TypeManagerPage', () => {
  it('renders types; builtins have no delete, customs do', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByDisplayValue('Person')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Deity')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /delete type Person/i })).toBeNull()
    expect(screen.getByRole('button', { name: /delete type Deity/i })).toBeInTheDocument()
  })

  it('creates a custom type', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByDisplayValue('Person')
    await userEvent.type(screen.getByLabelText(/new type/i), 'Spirit')
    await userEvent.click(screen.getByRole('button', { name: /create type/i }))
    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find(
        (arg): arg is Request =>
          arg instanceof Request && arg.method === 'POST' && !arg.url.includes('duplicate'),
      )
    expect(post).toBeDefined()
    expect(await post!.clone().json()).toMatchObject({ name: 'Spirit' })
  })

  it('renames a builtin type (name is editable; key is not shown as editable)', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    const nameInput = await screen.findByDisplayValue('Person')
    await userEvent.clear(nameInput)
    await userEvent.type(nameInput, 'Character')
    await userEvent.click(screen.getByRole('button', { name: /save type Character/i }))
    const patch = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'PATCH')
    expect(patch).toBeDefined()
    expect(patch!.url).toContain('/entities/types/t-person')
    expect(await patch!.clone().json()).toMatchObject({ name: 'Character' })
  })

  it('disables save when a type name is cleared, and fires no PATCH', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    const nameInput = await screen.findByDisplayValue('Deity')
    await userEvent.clear(nameInput)
    const save = screen.getByRole('button', { name: /save type/i })
    expect(save).toBeDisabled()
    await userEvent.click(save)
    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'PATCH',
      ),
    ).toBe(false)
  })

  it('refuses to save a whitespace-only icon', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    const icon = (await screen.findAllByLabelText('Icon'))[0]
    await userEvent.clear(icon)
    await userEvent.type(icon, '   ')
    const save = await screen.findByRole('button', { name: /save type/i })
    expect(save).toBeDisabled()
  })

  it('surfaces delete 409s', async () => {
    vi.stubGlobal('fetch', stubApi({ deleteStatus: 409 }))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPage()
    await screen.findByDisplayValue('Deity')
    await userEvent.click(screen.getByRole('button', { name: /delete type Deity/i }))
    expect(await screen.findByText(/3 entities still use this type/i)).toBeInTheDocument()
  })

  it('edits custom relationship-type labels, not builtins', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByDisplayValue('rival of')
    expect(screen.queryByDisplayValue('born in')).toBeNull() // builtin: read-only text
    const label = screen.getByDisplayValue('rival of')
    await userEvent.clear(label)
    await userEvent.type(label, 'nemesis of')
    await userEvent.click(screen.getByRole('button', { name: /save relationship type/i }))
    const patch = fetchMock.mock.calls
      .map((c) => c[0])
      .find(
        (arg): arg is Request =>
          arg instanceof Request &&
          arg.method === 'PATCH' &&
          arg.url.includes('/relationships/types/rt-rival'),
      )
    expect(patch).toBeDefined()
    expect(await patch!.clone().json()).toMatchObject({ forward_label: 'nemesis of' })
  })
})
