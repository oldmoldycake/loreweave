import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import WritingPage from '../writing/WritingPage'
import EntityHistoryPage from './EntityHistoryPage'
import EntityVersionPage from './EntityVersionPage'

const NO_DATES = {
  start_era_id: null, start_year: null, start_month: null, start_day: null,
  end_era_id: null, end_year: null, end_month: null, end_day: null,
}
const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9',
    is_builtin: true, sort_order: 0 },
  { id: 't-place', key: 'place', name: 'Place', icon: 'map', color: '#3e5ba9',
    is_builtin: true, sort_order: 1 },
]
const field = (id: string, label: string, field_type: string, config = {}) => ({
  id, entity_type_id: 't-person', key: id, label, field_type, config, required: false,
  sort_order: 0, created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
})
const FIELDS = [
  field('f-age', 'Age', 'number'),
  field('f-alive', 'Alive', 'boolean'),
  field('f-home', 'Home', 'reference'),
]
const content = (over: object) => ({
  entity_type_id: 't-person', name: 'Frodo', summary: '', body: '', dev_notes: '',
  custom_fields: {}, ...NO_DATES, ...over,
})
const ENTITY = {
  id: 'e1', slug: 'frodo', tags: [], hidden_from_public: true, portrait_media_id: null,
  created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-14T12:00:00Z',
  ...content({ name: 'Frodo Baggins', body: 'A ring-bearer.', custom_fields: { 'f-age': 50, 'f-alive': true } }),
}
const item = (number: number, changes: string[], author: string | null = 'Ana') => ({
  number, changes, author, created_at: `2026-07-1${number}T12:00:00Z`,
})

function stubApi(routes: Record<string, unknown>) {
  const patches: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: Request) => {
    const url = new URL(input.url)
    const path = url.pathname.replace('/api/worlds/w1', '')
    if (input.method === 'PATCH') {
      patches.push(await input.json())
      return jsonResponse(ENTITY)
    }
    for (const [route, body] of Object.entries(routes))
      if (path + url.search === route || path === route)
        return body instanceof Response ? body.clone() : jsonResponse(body)
    if (path === '/entities/types') return jsonResponse(TYPES)
    if (path === '/entities/types/t-person/fields') return jsonResponse(FIELDS)
    if (path === '/entities/e1') return jsonResponse(ENTITY)
    if (path === '/graph/overview')
      return jsonResponse({ nodes: [], edges: [], mentions: [], truncated: false })
    if (path === '/entities/e1/links') return jsonResponse({ resolved: [], unresolved: [] })
    return jsonResponse([])
  }))
  return patches
}

function renderAt(route: string) {
  renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/entities/:entityId" element={<p>the entity page</p>} />
      <Route path="/worlds/:worldId/entities/:entityId/edit" element={<WritingPage />} />
      <Route path="/worlds/:worldId/entities/:entityId/history" element={<EntityHistoryPage />} />
      <Route path="/worlds/:worldId/entities/:entityId/history/:number" element={<EntityVersionPage />} />
    </Routes>,
    { route: `/worlds/w1/entities/e1${route}` },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('EntityHistoryPage', () => {
  it('lists what changed and who did it, newest first', async () => {
    stubApi({
      '/entities/e1/versions': {
        items: [item(4, ['name', 'custom_fields']), item(3, []), item(2, ['body'], null), item(1, [])],
        total: 4,
      },
    })
    renderAt('/history')
    const links = within(await screen.findByRole('list')).getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual([
      expect.stringMatching(/^Name, fieldsCurrentAna · /),
      expect.stringMatching(/^Something that has been deleted sinceAna · /),
      expect.stringMatching(/^BodyUnknown · /),
      expect.stringMatching(/^Oldest versionAna · /),
    ])
    expect(links[2]).toHaveAttribute('href', '/worlds/w1/entities/e1/history/2')
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
  })

  it('loads older ones when asked to', async () => {
    stubApi({
      '/entities/e1/versions?limit=50&offset=0': { items: [item(3, ['body']), item(2, ['name'])], total: 3 },
      '/entities/e1/versions?limit=50&offset=2': { items: [item(1, [])], total: 3 },
    })
    renderAt('/history')
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    expect(await screen.findByText('Oldest version')).toBeInTheDocument()
    expect(screen.getAllByText('Current')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
  })

  it('says so when there is nothing yet', async () => {
    stubApi({ '/entities/e1/versions': { items: [], total: 0 } })
    renderAt('/history')
    expect(await screen.findByText(/Nothing here yet/)).toBeInTheDocument()
  })

  it('shows why it could not be loaded', async () => {
    stubApi({ '/entities/e1/versions': jsonResponse({ detail: 'Insufficient role' }, 403) })
    renderAt('/history')
    expect(await screen.findByText('Insufficient role')).toBeInTheDocument()
  })
})

describe('EntityVersionPage', () => {
  const changes = async () => {
    const heading = await screen.findByRole('heading', { name: 'What changed' })
    const section = heading.closest('section')!
    await within(section).findAllByRole('term')
    return section
  }

  it('shows what changed, and what it said', async () => {
    stubApi({
      '/entities/e1/versions': { items: [item(3, [])], total: 3 },
      '/entities/e1/versions/2': {
        ...item(2, []),
        ...content({ name: 'Frodo', body: 'A brave hobbit.', custom_fields: { 'f-age': 33, 'f-home': 'e-gone' } }),
        previous: content({ name: 'Bingo', body: 'A hobbit.', custom_fields: { 'f-alive': false } }),
      },
      '/entities/e-gone': jsonResponse({ detail: 'Entity not found' }, 404),
    })
    renderAt('/history/2')
    const section = await changes()
    const row = (label: string) =>
      within(section).getByText(label, { selector: 'dt' }).nextElementSibling!.textContent
    await waitFor(() => expect(row('Home')).toBe('nothing→deleted entity'))
    expect(row('Name')).toBe('Bingo→Frodo')
    expect(row('Age')).toBe('nothing→33')
    expect(row('Alive')).toBe('No→nothing')
    expect(within(section).getByText('brave', { exact: false, selector: 'ins' })).toBeInTheDocument()
    expect(within(section).queryByText('Summary')).not.toBeInTheDocument()
    expect(screen.getByText('A brave hobbit.')).toBeInTheDocument()

    expect(screen.getByRole('link', { name: 'Older' })).toHaveAttribute(
      'href', '/worlds/w1/entities/e1/history/1',
    )
    expect(screen.getByRole('link', { name: 'Newer' })).toHaveAttribute(
      'href', '/worlds/w1/entities/e1/history/3',
    )
    expect(screen.getByRole('link', { name: 'Restore' })).toHaveAttribute(
      'href', '/worlds/w1/entities/e1/edit?version=2',
    )
  })

  it('has nothing to restore on the current one, and nothing older than the first', async () => {
    stubApi({
      '/entities/e1/versions': { items: [item(1, [])], total: 1 },
      '/entities/e1/versions/1': { ...item(1, []), ...content({}), previous: null },
    })
    renderAt('/history/1')
    expect(await screen.findByText('Current')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'What changed' })).not.toBeInTheDocument()
    for (const name of ['Older', 'Newer', 'Restore'])
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument()
  })

  it('copes with a change that can no longer be shown', async () => {
    stubApi({
      '/entities/e1/versions': { items: [item(2, [])], total: 2 },
      '/entities/e1/versions/2': {
        ...item(2, []), ...content({ entity_type_id: null }), previous: content({ entity_type_id: null }),
      },
    })
    renderAt('/history/2')
    expect(await screen.findByText('Something that has been deleted since.')).toBeInTheDocument()
    expect(screen.getByText('Deleted type')).toBeInTheDocument()
  })
})

describe('Restoring', () => {
  const old = content({ body: 'A hobbit.', dev_notes: 'Old plan.', custom_fields: { 'f-age': 33 } })

  it('edits it, starting from the old version', async () => {
    const patches = stubApi({
      '/entities/e1/versions/1': { ...item(1, []), ...old, previous: null },
    })
    renderAt('/edit?version=1')
    expect(await screen.findByText(/This is version 1, from .* Save to restore it\./)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(await screen.findByLabelText('Age')).toHaveValue(33)
    expect(screen.getByLabelText('Name')).toHaveValue('Frodo')
    expect(patches).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }))
    expect(await screen.findByText('Entity saved')).toBeInTheDocument()
    expect(patches).toEqual([
      {
        entity_type_id: 't-person', name: 'Frodo', summary: '', body: 'A hobbit.',
        dev_notes: 'Old plan.',
        // It has the last one now, but not back then
        custom_fields: { 'f-age': 33, 'f-alive': null },
        // No dates: they're the same
      },
    ])
  })

  it('leaves the type and its fields alone if the old type is gone', async () => {
    const patches = stubApi({
      '/entities/e1/versions/1': {
        ...item(1, []), ...old, entity_type_id: null, custom_fields: {}, previous: null,
      },
    })
    renderAt('/edit?version=1')
    expect(await screen.findByText(/So do the type and its fields/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(await screen.findByLabelText('Age')).toHaveValue(50)
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }))
    await screen.findByText('Entity saved')
    expect(patches[0]).toMatchObject({
      entity_type_id: 't-person', body: 'A hobbit.',
      custom_fields: { 'f-age': 50, 'f-alive': true },
    })
  })

  it('does not offer the page for a version that is not there', async () => {
    stubApi({ '/entities/e1/versions/9': jsonResponse({ detail: 'Version not found' }, 404) })
    renderAt('/edit?version=9')
    expect(await screen.findByText('Version not found')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument()
  })
})
