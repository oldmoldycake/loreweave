import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { TYPE_COLOR_PALETTE } from '../../components/ui'
import TypeManagerPage from './TypeManagerPage'

const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9',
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

function stubApi({ deleteStatus = 204, types = TYPES as unknown[] } = {}) {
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
    if (url.includes('/entities/types')) return jsonResponse(types)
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
    // Rows are collapsed by default: name shows as text, not an input.
    expect(await screen.findByText('Person')).toBeInTheDocument()
    expect(screen.getByText('Deity')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /delete type Person/i })).toBeNull()
    expect(screen.getByRole('button', { name: /delete type Deity/i })).toBeInTheDocument()
  })

  it('creates a custom type using the next palette default color', async () => {
    const fetchMock = stubApi({ types: [] })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await userEvent.type(await screen.findByLabelText(/new type/i), 'Spirit')
    await userEvent.click(screen.getByRole('button', { name: /create type/i }))
    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find(
        (arg): arg is Request =>
          arg instanceof Request && arg.method === 'POST' && !arg.url.includes('duplicate'),
      )
    expect(post).toBeDefined()
    expect(await post!.clone().json()).toMatchObject({
      name: 'Spirit',
      color: TYPE_COLOR_PALETTE[0],
    })
  })

  it('creates a custom type carrying the icon picked in the new-type form', async () => {
    const fetchMock = stubApi({ types: [] })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await userEvent.type(await screen.findByLabelText(/new type/i), 'Spirit')
    await userEvent.click(screen.getByRole('button', { name: /icon: box/i }))
    await userEvent.click(await screen.findByRole('button', { name: /^use icon ghost$/i }))
    await userEvent.click(screen.getByRole('button', { name: /create type/i }))
    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find(
        (arg): arg is Request =>
          arg instanceof Request && arg.method === 'POST' && !arg.url.includes('duplicate'),
      )
    expect(post).toBeDefined()
    expect(await post!.clone().json()).toMatchObject({ name: 'Spirit', icon: 'ghost' })
  })

  it('has noValidate on the new-type form so the browser never shows native bubbles', async () => {
    vi.stubGlobal('fetch', stubApi({ types: [] }))
    renderPage()
    const newType = await screen.findByLabelText(/new type/i)
    expect(newType.closest('form')).toHaveAttribute('novalidate')
  })

  it('renders an inline error and focuses the name field when creating a type with an empty name', async () => {
    const fetchMock = stubApi({ types: [] })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByLabelText(/new type/i)
    await userEvent.click(screen.getByRole('button', { name: /create type/i }))

    expect(await screen.findByText('New type is required.')).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByLabelText(/new type/i))
    expect(screen.getByLabelText(/new type/i)).toHaveAttribute('aria-invalid', 'true')
    expect(
      fetchMock.mock.calls.some(
        (c) =>
          c[0] instanceof Request && c[0].method === 'POST' && !c[0].url.includes('duplicate'),
      ),
    ).toBe(false)
  })

  it('clears the inline error once the new-type name field is edited', async () => {
    const fetchMock = stubApi({ types: [] })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByLabelText(/new type/i)
    await userEvent.click(screen.getByRole('button', { name: /create type/i }))
    expect(await screen.findByText('New type is required.')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/new type/i), 'S')
    expect(screen.queryByText('New type is required.')).not.toBeInTheDocument()
  })

  it('renames a builtin type (name is editable; key is not shown as editable)', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: /edit type person/i }))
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
    await userEvent.click(await screen.findByRole('button', { name: /edit type deity/i }))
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

  it('replaces the raw icon text input with a searchable icon picker', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByText('Person')
    // The icon picker lives in the expanded editor — open both rows.
    await userEvent.click(screen.getByRole('button', { name: /edit type person/i }))
    await userEvent.click(screen.getByRole('button', { name: /edit type deity/i }))
    expect(screen.queryByRole('textbox', { name: /icon/i })).toBeNull()
    expect(screen.getByRole('button', { name: /icon: user/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /icon: crown/i })).toBeInTheDocument()
  })

  it('picking a new icon marks the row dirty and saves it', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText('Person')
    await userEvent.click(screen.getByRole('button', { name: /edit type person/i }))
    await userEvent.click(screen.getByRole('button', { name: /icon: user/i }))
    await userEvent.click(
      await screen.findByRole('button', { name: /use icon crown/i }),
    )
    await userEvent.click(await screen.findByRole('button', { name: /save type person/i }))
    const patch = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'PATCH')
    expect(patch).toBeDefined()
    expect(await patch!.clone().json()).toMatchObject({ icon: 'crown' })
  })

  it('surfaces delete 409s through the confirm dialog', async () => {
    vi.stubGlobal('fetch', stubApi({ deleteStatus: 409 }))
    renderPage()
    await screen.findByText('Deity')
    await userEvent.click(screen.getByRole('button', { name: /delete type Deity/i }))
    const dialog = await screen.findByRole('alertdialog', { name: /Delete type Deity\?/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(/3 entities still use this type/i)).toBeInTheDocument()
  })

  it('deletes a custom relationship type through the confirm dialog', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText('rival of')
    await userEvent.click(
      screen.getByRole('button', { name: /delete relationship type rival-of/i }),
    )
    const dialog = await screen.findByRole('alertdialog', {
      name: /Delete relationship type rival of\?/i,
    })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          (c) =>
            c[0] instanceof Request &&
            c[0].method === 'DELETE' &&
            c[0].url.includes('/relationships/types/rt-rival'),
        ),
      ).toBe(true),
    )
  })

  it('edits custom relationship-type labels, not builtins', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    // Custom row is collapsed: expand it to reveal the editable label input.
    await userEvent.click(
      await screen.findByRole('button', { name: /edit relationship type rival-of/i }),
    )
    expect(screen.queryByDisplayValue('born in')).toBeNull() // builtin: read-only text
    const label = await screen.findByDisplayValue('rival of')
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
