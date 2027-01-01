import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { getEntityOptions, getWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import type { EntityOut } from '../../api/generated/types.gen'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import BatchBar from './BatchBar'

const ENTITY = (id: string, name: string, typeId = 't-person'): EntityOut => ({
  id, entity_type_id: typeId, name, slug: id, summary: '', body: '',
  dev_notes: '', tags: [], custom_fields: {}, hidden_from_public: false,
  start_year: null, start_month: null, start_day: null,
  end_year: null, end_month: null, end_day: null,
  start_era_id: null, end_era_id: null,
  created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
})

const FIELDS = [
  { id: 'f-age', entity_type_id: 't-person', key: 'age', label: 'Age',
    field_type: 'number', config: {}, required: false, sort_order: 0,
    created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z' },
]
const RTYPES = [
  { id: 'rt-born', key: 'born-in', forward_label: 'born in', inverse_label: 'birthplace of',
    is_directional: true, is_symmetric: false, is_builtin: true, sort_order: 3 },
]

function stubApi({ result = { updated: 2, skipped: 0 } } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (req?.method === 'POST' && url.includes('/batch')) return jsonResponse(result)
    if (url.includes('/fields')) return jsonResponse(FIELDS)
    if (url.includes('/relationships/types')) return jsonResponse(RTYPES)
    if (url.includes('/search'))
      return jsonResponse([
        { id: 'e-shire', name: 'The Shire', slug: 'the-shire',
          entity_type_id: 't-place', rank: 1, snippet: '' },
      ])
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('BatchBar', () => {
  it('bulk-tags the selection', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <BatchBar
        worldId="w1"
        selected={[ENTITY('e1', 'Frodo'), ENTITY('e2', 'Sam')]}
        onClear={vi.fn()}
      />,
    )
    await userEvent.type(screen.getByLabelText(/tags/i), 'hobbit, shire-folk')
    await userEvent.click(screen.getByRole('button', { name: /apply/i }))

    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'POST')
    expect(post).toBeDefined()
    expect(await post!.clone().json()).toEqual({
      operation: 'add_tags',
      entity_ids: ['e1', 'e2'],
      tags: ['hobbit', 'shire-folk'],
    })
    expect(
      await screen.findByText(/updated 2/i, { selector: 'p' }),
    ).toBeInTheDocument()
  })

  it('bulk-sets a field for a single-type selection', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <BatchBar
        worldId="w1"
        selected={[ENTITY('e1', 'Frodo'), ENTITY('e2', 'Sam')]}
        onClear={vi.fn()}
      />,
    )
    await userEvent.click(screen.getByLabelText(/operation/i))
    await userEvent.click(await screen.findByRole('option', { name: 'Set field' }))
    await userEvent.click(await screen.findByLabelText(/^field$/i))
    await userEvent.click(await screen.findByRole('option', { name: 'Age' }))
    await userEvent.type(screen.getByLabelText(/value/i), '50')
    await userEvent.click(screen.getByRole('button', { name: /apply/i }))

    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'POST')
    expect(await post!.clone().json()).toEqual({
      operation: 'set_field',
      entity_ids: ['e1', 'e2'],
      field_definition_id: 'f-age',
      value: 50,
    })
  })

  it('disables set-field for mixed-type selections', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderWithProviders(
      <BatchBar
        worldId="w1"
        selected={[ENTITY('e1', 'Frodo'), ENTITY('e2', 'The Shire', 't-place')]}
        onClear={vi.fn()}
      />,
    )
    await userEvent.click(screen.getByLabelText(/operation/i))
    await userEvent.click(await screen.findByRole('option', { name: 'Set field' }))
    expect(
      await screen.findByText(/select entities of one type/i),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /apply/i })).toBeDisabled()
  })

  it('disables Apply and posts nothing when no selected entities are visible', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <BatchBar worldId="w1" selected={[]} onClear={vi.fn()} />,
    )
    await userEvent.type(screen.getByLabelText(/tags/i), 'hobbit')
    const apply = screen.getByRole('button', { name: /apply/i })
    expect(apply).toBeDisabled()
    await userEvent.click(apply)
    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'POST')
    expect(post).toBeUndefined()
  })

  it('blocks Apply with a message when a number value is not numeric', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <BatchBar
        worldId="w1"
        selected={[ENTITY('e1', 'Frodo'), ENTITY('e2', 'Sam')]}
        onClear={vi.fn()}
      />,
    )
    await userEvent.click(screen.getByLabelText(/operation/i))
    await userEvent.click(await screen.findByRole('option', { name: 'Set field' }))
    await userEvent.click(await screen.findByLabelText(/^field$/i))
    await userEvent.click(await screen.findByRole('option', { name: 'Age' }))
    await userEvent.type(screen.getByLabelText(/value/i), 'abc')
    expect(await screen.findByText(/value must be a number/i)).toBeInTheDocument()
    const apply = screen.getByRole('button', { name: /apply/i })
    expect(apply).toBeDisabled()
    await userEvent.click(apply)
    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'POST')
    expect(post).toBeUndefined()
  })

  it('bulk-adds a relationship and reports skips', async () => {
    const fetchMock = stubApi({ result: { updated: 1, skipped: 1 } })
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <BatchBar
        worldId="w1"
        selected={[ENTITY('e1', 'Frodo'), ENTITY('e2', 'Sam')]}
        onClear={vi.fn()}
      />,
    )
    await userEvent.click(screen.getByLabelText(/operation/i))
    await userEvent.click(await screen.findByRole('option', { name: 'Add relationship' }))
    await userEvent.click(await screen.findByLabelText(/relationship type/i))
    await userEvent.click(await screen.findByRole('option', { name: 'born in' }))
    await userEvent.type(screen.getByPlaceholderText(/find an entity/i), 'Sh')
    await userEvent.click(await screen.findByRole('button', { name: 'The Shire' }))
    await userEvent.click(screen.getByRole('button', { name: /apply/i }))

    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'POST')
    expect(await post!.clone().json()).toEqual({
      operation: 'add_relationship',
      entity_ids: ['e1', 'e2'],
      relationship_type_id: 'rt-born',
      target_entity_id: 'e-shire',
    })
    expect(
      await screen.findByText(/updated 1 · skipped 1/i, { selector: 'p' }),
    ).toBeInTheDocument()
  })

  it('bulk-hides the selection from public', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <BatchBar
        worldId="w1"
        selected={[ENTITY('e1', 'Frodo'), ENTITY('e2', 'Sam')]}
        onClear={vi.fn()}
      />,
    )
    await userEvent.click(screen.getByLabelText(/operation/i))
    await userEvent.click(await screen.findByRole('option', { name: 'Hide from public' }))
    await userEvent.click(screen.getByRole('button', { name: /apply/i }))

    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'POST')
    expect(await post!.clone().json()).toEqual({
      operation: 'set_hidden_from_public',
      entity_ids: ['e1', 'e2'],
      value: true,
    })
  })

  it('bulk-restores the selection to public', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <BatchBar
        worldId="w1"
        selected={[ENTITY('e1', 'Frodo'), ENTITY('e2', 'Sam')]}
        onClear={vi.fn()}
      />,
    )
    await userEvent.click(screen.getByLabelText(/operation/i))
    await userEvent.click(await screen.findByRole('option', { name: 'Stop hiding from public' }))
    await userEvent.click(screen.getByRole('button', { name: /apply/i }))

    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'POST')
    expect(await post!.clone().json()).toEqual({
      operation: 'set_hidden_from_public',
      entity_ids: ['e1', 'e2'],
      value: false,
    })
  })

  it('asks again for the world and for its entities that were open before', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    const { queryClient } = renderWithProviders(
      <BatchBar worldId="w1" selected={[ENTITY('e1', 'Frodo')]} onClear={vi.fn()} />,
    )
    for (const [world_id, entity_id] of [['w1', 'e1'], ['w1', 'e2'], ['w2', 'e3']]) {
      await queryClient.prefetchQuery(getEntityOptions({ path: { world_id, entity_id } }))
      await queryClient.prefetchQuery(getWorldOptions({ path: { world_id } }))
    }
    fetchMock.mockClear()

    await userEvent.type(screen.getByLabelText(/tags/i), 'hobbit')
    await userEvent.click(screen.getByRole('button', { name: /apply/i }))

    await screen.findByText(/updated 2/i, { selector: 'p' })
    await waitFor(() =>
      expect(fetchMock.mock.calls.map(([req]) => new URL(req.url).pathname).sort()).toEqual([
        '/api/worlds/w1',
        '/api/worlds/w1/entities/batch',
        '/api/worlds/w1/entities/e1',
        '/api/worlds/w1/entities/e2',
      ]),
    )
  })
})
