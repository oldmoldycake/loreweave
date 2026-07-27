import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import { PinEditor } from './PinEditor'
import type { MapFeatureOut } from '../../api/generated/types.gen'

const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: '', color: '', is_builtin: true, sort_order: 0 },
  { id: 't-place', key: 'place', name: 'Place', icon: '', color: '', is_builtin: true, sort_order: 1 },
]

const PIN: MapFeatureOut = {
  id: 'p1',
  map_id: 'm1',
  kind: 'pin',
  geometry: { x: 0.5, y: 0.5 },
  style: {},
  group_id: null,
  sort_order: 0,
  label: null,
  hidden_from_public: false,
  entity: {
    id: 'e-frodo',
    name: 'Frodo',
    slug: 'frodo',
    entity_type_id: 't-person',
    summary: '',
    portrait_media_id: null,
    portrait_thumb_ready: false,
  },
  target_map: null,
}

function requests(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .map((c) => c[0])
    .filter((r): r is Request => r instanceof Request)
}

function stubApi({
  searchResults = [] as unknown[],
  createdEntity = { id: 'e-new', name: 'New One', slug: 'new-one', entity_type_id: 't-place', summary: '' },
} = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (req?.method === 'POST' && url.endsWith('/features')) return jsonResponse({ ...PIN, id: 'pin-new' }, 201)
    if (req?.method === 'POST' && url.endsWith('/entities')) return jsonResponse(createdEntity, 201)
    if (req?.method === 'PATCH') return jsonResponse({ ...PIN })
    if (req?.method === 'DELETE') return new Response(null, { status: 204 })
    if (url.includes('/entities/types')) return jsonResponse(TYPES)
    if (url.includes('/search')) return jsonResponse(searchResults)
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('PinEditor', () => {
  it('create mode: searches, picks an entity, and POSTs the pin with entity_id', async () => {
    const fetchMock = stubApi({
      searchResults: [{ id: 'e-frodo', name: 'Frodo', slug: 'frodo', entity_type_id: 't-person', rank: 1 }],
    })
    vi.stubGlobal('fetch', fetchMock)
    const onDone = vi.fn()
    renderWithProviders(
      <PinEditor
        worldId="w1"
        mapId="m1"
        mode="create"
        draft={{ x: 0.4, y: 0.6 }}
        otherMaps={[]}
        onDone={onDone}
      />,
    )

    await userEvent.type(screen.getByRole('textbox', { name: 'find an entity' }), 'fro')
    await userEvent.click(await screen.findByRole('button', { name: 'Frodo' }))
    // Picking the chip clears the search UI and shows the picked entity.
    expect(screen.queryByRole('textbox', { name: 'find an entity' })).not.toBeInTheDocument()
    expect(screen.getByText('Frodo')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Add pin' }))

    await waitFor(() => expect(onDone).toHaveBeenCalled())
    const post = requests(fetchMock).find((r) => r.method === 'POST' && r.url.endsWith('/features'))
    expect(post).toBeDefined()
    const body = JSON.parse(await post!.clone().text())
    expect(body).toMatchObject({
      kind: 'pin',
      geometry: { x: 0.4, y: 0.6 },
      entity_id: 'e-frodo',
    })
  })

  it('create mode: a free pin with just a label POSTs label with no entity/map link', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    const onDone = vi.fn()
    renderWithProviders(
      <PinEditor
        worldId="w1"
        mapId="m1"
        mode="create"
        draft={{ x: 0.1, y: 0.2 }}
        otherMaps={[]}
        onDone={onDone}
      />,
    )

    await userEvent.type(screen.getByRole('textbox', { name: 'pin label' }), 'Old Forest')
    await userEvent.click(screen.getByRole('button', { name: 'Add pin' }))

    await waitFor(() => expect(onDone).toHaveBeenCalled())
    const post = requests(fetchMock).find((r) => r.method === 'POST' && r.url.endsWith('/features'))
    expect(post).toBeDefined()
    const body = JSON.parse(await post!.clone().text())
    expect(body).toMatchObject({
      kind: 'pin',
      geometry: { x: 0.1, y: 0.2 },
      label: 'Old Forest',
      entity_id: null,
      target_map_id: null,
    })
  })

  it('create mode: inline entity creation POSTs the entity, then the pin with its id', async () => {
    const fetchMock = stubApi({
      createdEntity: { id: 'e-mordor', name: 'Mordor', slug: 'mordor', entity_type_id: 't-place', summary: '' },
    })
    vi.stubGlobal('fetch', fetchMock)
    const onDone = vi.fn()
    renderWithProviders(
      <PinEditor
        worldId="w1"
        mapId="m1"
        mode="create"
        draft={{ x: 0.3, y: 0.3 }}
        otherMaps={[]}
        onDone={onDone}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: /new entity/i }))
    await userEvent.type(screen.getByRole('textbox', { name: 'new entity name' }), 'Mordor')
    await userEvent.click(screen.getByRole('combobox', { name: 'new entity type' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Place' }))
    await userEvent.click(screen.getByRole('button', { name: 'Add pin' }))

    await waitFor(() => expect(onDone).toHaveBeenCalled())
    const entityPost = requests(fetchMock).find((r) => r.method === 'POST' && r.url.endsWith('/entities'))
    expect(entityPost).toBeDefined()
    expect(JSON.parse(await entityPost!.clone().text())).toEqual({
      name: 'Mordor',
      entity_type_id: 't-place',
    })
    const pinPost = requests(fetchMock).find((r) => r.method === 'POST' && r.url.endsWith('/features'))
    expect(pinPost).toBeDefined()
    expect(JSON.parse(await pinPost!.clone().text())).toMatchObject({ entity_id: 'e-mordor' })
  })

  it('create mode: inline entity creation failure surfaces an error and never POSTs the pin', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : null
      const url = String(req ? req.url : input)
      if (req?.method === 'POST' && url.endsWith('/entities'))
        return jsonResponse({ detail: 'Name already taken' }, 422)
      if (url.includes('/entities/types')) return jsonResponse(TYPES)
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)
    const onDone = vi.fn()
    renderWithProviders(
      <PinEditor
        worldId="w1"
        mapId="m1"
        mode="create"
        draft={{ x: 0.3, y: 0.3 }}
        otherMaps={[]}
        onDone={onDone}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: /new entity/i }))
    await userEvent.type(screen.getByRole('textbox', { name: 'new entity name' }), 'Mordor')
    await userEvent.click(screen.getByRole('combobox', { name: 'new entity type' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Place' }))
    // No unhandled-rejection assertion needed — vitest fails the run itself
    // on one, so a clean pass here already proves the mutateAsync() rejection
    // was caught.
    await userEvent.click(screen.getByRole('button', { name: 'Add pin' }))

    expect(await screen.findByText('Name already taken')).toBeInTheDocument()
    expect(
      requests(fetchMock).some((r) => r.method === 'POST' && r.url.endsWith('/features')),
    ).toBe(false)
    expect(onDone).not.toHaveBeenCalled()
  })

  it('edit mode: Save PATCHes only the fields that changed', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    const onDone = vi.fn()
    renderWithProviders(
      <PinEditor worldId="w1" mapId="m1" mode="edit" pin={PIN} otherMaps={[]} onDone={onDone} />,
    )

    await userEvent.type(screen.getByRole('textbox', { name: 'pin label' }), 'Bag End')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(onDone).toHaveBeenCalled())
    const patch = requests(fetchMock).find((r) => r.method === 'PATCH')
    expect(patch).toBeDefined()
    expect(patch!.url).toContain('/features/p1')
    expect(JSON.parse(await patch!.clone().text())).toEqual({ label: 'Bag End' })
  })

  it('edit mode: clearing the linked entity PATCHes an explicit null, leaving the unchanged label unsent', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    const onDone = vi.fn()
    const pinWithLabel: MapFeatureOut = { ...PIN, label: 'Bag End' }
    renderWithProviders(
      <PinEditor worldId="w1" mapId="m1" mode="edit" pin={pinWithLabel} otherMaps={[]} onDone={onDone} />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'clear entity' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(onDone).toHaveBeenCalled())
    const patch = requests(fetchMock).find((r) => r.method === 'PATCH')
    expect(patch).toBeDefined()
    expect(patch!.url).toContain('/features/p1')
    // Equality-based diff: entity_id explicitly nulled, label untouched and
    // therefore absent — pins this against a future truthiness refactor
    // (`if (entityId)` would wrongly skip sending `null`).
    expect(JSON.parse(await patch!.clone().text())).toEqual({ entity_id: null })
  })

  it('edit mode: Delete requires confirmation, then DELETEs the pin', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    const onDone = vi.fn()
    renderWithProviders(
      <PinEditor worldId="w1" mapId="m1" mode="edit" pin={PIN} otherMaps={[]} onDone={onDone} />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete this pin?' })
    expect(requests(fetchMock).some((r) => r.method === 'DELETE')).toBe(false)

    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      const del = requests(fetchMock).find((r) => r.method === 'DELETE')
      expect(del).toBeDefined()
      expect(del!.url).toContain('/features/p1')
    })
    expect(onDone).toHaveBeenCalled()
  })
})
