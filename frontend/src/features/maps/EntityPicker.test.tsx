import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { EntityPicker } from './EntityPicker'

const SEARCH_HITS = [
  { id: 'e1', name: 'Valdric', slug: 'valdric', entity_type_id: 't1', rank: 1, snippet: '' },
]
const TYPES = [
  {
    id: 't1',
    key: 'nation',
    name: 'Nation',
    icon: 'flag',
    color: '#3e5ba9',
    is_builtin: false,
    sort_order: 0,
  },
]

/** The generated client calls `fetch(new Request(...))`, so method and url are
 * read off the Request rather than an init argument. */
function mockFetch() {
  return vi.fn((input: RequestInfo | URL) => {
    const request = input instanceof Request ? input : null
    const url = String(request ? request.url : input)
    const method = request?.method ?? 'GET'
    if (url.includes('/search')) return Promise.resolve(jsonResponse(SEARCH_HITS))
    if (url.includes('/entities/types')) return Promise.resolve(jsonResponse(TYPES))
    if (url.includes('/entities') && method === 'POST')
      return Promise.resolve(
        jsonResponse({ id: 'new1', name: 'Thalassine', slug: 'thalassine' }, 201),
      )
    return Promise.resolve(jsonResponse([]))
  })
}

const searchedUrls = () =>
  (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls
    .map((c) => c[0])
    .map((arg) => String(arg instanceof Request ? arg.url : arg))

afterEach(() => vi.unstubAllGlobals())

describe('EntityPicker', () => {
  beforeEach(() => vi.stubGlobal('fetch', mockFetch()))

  it('searches and reports the pick', async () => {
    const onChange = vi.fn()
    renderWithProviders(<EntityPicker worldId="w1" value={null} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText(/find an entity/i), { target: { value: 'val' } })
    await waitFor(() => expect(screen.getByText('Valdric')).toBeInTheDocument())
    fireEvent.click(screen.getByText('Valdric'))
    expect(onChange).toHaveBeenCalledWith({ id: 'e1', name: 'Valdric' })
  })

  it('does not search under two characters', async () => {
    renderWithProviders(<EntityPicker worldId="w1" value={null} onChange={vi.fn()} />)
    fireEvent.change(screen.getByLabelText(/find an entity/i), { target: { value: 'v' } })
    await waitFor(() => {
      expect(searchedUrls().some((u) => u.includes('/search'))).toBe(false)
    })
  })

  it('shows the current pick as a removable chip', () => {
    const onChange = vi.fn()
    renderWithProviders(
      <EntityPicker worldId="w1" value={{ id: 'e1', name: 'Valdric' }} onChange={onChange} />,
    )
    expect(screen.getByText('Valdric')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /clear entity/i }))
    expect(onChange).toHaveBeenCalledWith(null)
  })

  it('creates an entity inline and reports it as the pick', async () => {
    const onChange = vi.fn()
    renderWithProviders(<EntityPicker worldId="w1" value={null} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: /new entity/i }))
    fireEvent.change(screen.getByLabelText(/new entity name/i), { target: { value: 'Thalassine' } })
    // Base UI's Select is a combobox with a portaled listbox, not a native
    // select element — the same interaction PinEditor's tests used.
    await userEvent.click(screen.getByRole('combobox', { name: 'new entity type' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Nation' }))
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ id: 'new1', name: 'Thalassine' }))
  })

  it('refuses to create without a name and a type', async () => {
    renderWithProviders(<EntityPicker worldId="w1" value={null} onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /new entity/i }))
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }))
    expect(await screen.findByText(/needs a name and a type/i)).toBeInTheDocument()
  })

  it('clears the inline-create error and the selected type when leaving the create form', async () => {
    renderWithProviders(<EntityPicker worldId="w1" value={null} onChange={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: /new entity/i }))

    // Pick a type so there is something for it to (fail to) survive leaving the form.
    await userEvent.click(screen.getByRole('combobox', { name: 'new entity type' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Nation' }))

    await userEvent.click(screen.getByRole('button', { name: /^create$/i }))
    expect(screen.getByText('New entity needs a name and a type')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /back to search/i }))
    expect(screen.queryByText('New entity needs a name and a type')).not.toBeInTheDocument()

    // and the previously selected type does not survive into the next inline creation
    await userEvent.click(screen.getByRole('button', { name: /new entity/i }))
    expect(screen.getByRole('combobox', { name: 'new entity type' })).toHaveTextContent('Select…')
  })

  it('clears the inline-create error as soon as the user starts typing a name', async () => {
    renderWithProviders(<EntityPicker worldId="w1" value={null} onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /new entity/i }))
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }))
    expect(await screen.findByText(/needs a name and a type/i)).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText(/new entity name/i), 'T')
    expect(screen.queryByText(/needs a name and a type/i)).not.toBeInTheDocument()
  })
})
