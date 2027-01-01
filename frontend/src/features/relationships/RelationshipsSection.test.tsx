import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import RelationshipsSection from './RelationshipsSection'

const RTYPES = [
  { id: 'rt-born', key: 'born-in', forward_label: 'born in', inverse_label: 'birthplace of',
    is_directional: true, is_symmetric: false, is_builtin: true, sort_order: 3 },
  { id: 'rt-ally', key: 'ally-of', forward_label: 'ally of', inverse_label: 'ally of',
    is_directional: false, is_symmetric: true, is_builtin: true, sort_order: 8 },
]

const REF = (id: string, name: string) => ({ id, name, slug: id, entity_type_id: 't-person' })
const REL = (id: string, typeId: string, source: ReturnType<typeof REF>, target: ReturnType<typeof REF>) => ({
  id, relationship_type_id: typeId, source, target,
  start_year: null, start_month: null, start_day: null,
  end_year: null, end_month: null, end_day: null,
  note: '', weight: null, tags: [],
  created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
})

const FRODO = REF('e-frodo', 'Frodo')
const SAM = REF('e-sam', 'Sam')
const SHIRE = REF('e-shire', 'The Shire')

function stubApi({
  rels = [] as unknown[],
  createStatus = 201,
  total = null as number | null,
} = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (url.includes('/relationships/types')) return jsonResponse(RTYPES)
    if (url.includes('/calendars')) return jsonResponse([])
    if (url.includes('/search')) return jsonResponse([
      { id: SAM.id, name: 'Sam', slug: 'sam', entity_type_id: 't-person', rank: 1, snippet: '' },
    ])
    if (req?.method === 'POST')
      return createStatus === 201
        ? jsonResponse(REL('r-new', 'rt-born', FRODO, SHIRE), 201)
        : jsonResponse({ detail: 'These entities are already linked with this type' }, createStatus)
    if (req?.method === 'DELETE') return new Response(null, { status: 204 })
    if (req?.method === 'PATCH')
      return jsonResponse({ ...REL('r1', 'rt-born', FRODO, SHIRE), note: 'met at Bag End' })
    return jsonResponse({ items: rels, total: total ?? rels.length, limit: 200, offset: 0 })
  })
}

function renderSection(canEdit = true) {
  return renderWithProviders(
    <Routes>
      <Route
        path="/worlds/:worldId/entities/:entityId"
        element={<RelationshipsSection worldId="w1" entityId={FRODO.id} canEdit={canEdit} />}
      />
    </Routes>,
    { route: `/worlds/w1/entities/${FRODO.id}` },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('RelationshipsSection', () => {
  it('groups by label with direction-correct headings from both endpoints', async () => {
    vi.stubGlobal('fetch', stubApi({
      rels: [
        REL('r1', 'rt-born', FRODO, SHIRE),   // Frodo is source → "born in"
        REL('r2', 'rt-born', SAM, FRODO),     // Frodo is target → "birthplace of"
        REL('r3', 'rt-ally', SAM, FRODO),     // symmetric → "ally of"
      ],
    }))
    renderSection()
    expect(await screen.findByRole('heading', { name: 'born in' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'birthplace of' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'ally of' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'The Shire' })).toBeInTheDocument()
  })

  it('creates a relationship with endpoints swapped for inverse labels', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await userEvent.click(await screen.findByRole('button', { name: /add relationship/i }))
    // "birthplace of" is the inverse option of born-in: picked entity = source.
    await userEvent.click(screen.getByLabelText(/label/i))
    await userEvent.click(await screen.findByRole('option', { name: 'birthplace of' }))
    await userEvent.type(screen.getByPlaceholderText(/find an entity/i), 'Sa')
    await userEvent.click(await screen.findByRole('button', { name: 'Sam' }))
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))

    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'POST')
    expect(post).toBeDefined()
    const body = await post!.clone().json()
    expect(body.relationship_type_id).toBe('rt-born')
    expect(body.source_entity_id).toBe(SAM.id)   // swapped: Sam born in Frodo? No —
    expect(body.target_entity_id).toBe(FRODO.id) // "Frodo birthplace of Sam" = Sam born-in Frodo.
  })

  it('uses a type that was made on the spot', async () => {
    const mentor = {
      id: 'rt-new', key: 'mentor-of', forward_label: 'mentor of', inverse_label: 'pupil of',
      is_directional: true, is_symmetric: false, is_builtin: false, sort_order: 10,
    }
    let types = RTYPES
    const api = stubApi()
    const posts: { path: string; body: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', async (req: Request) => {
      const path = new URL(req.url).pathname
      if (req.method === 'POST') posts.push({ path, body: await req.clone().json() })
      if (!path.endsWith('/relationships/types')) return api(req)
      if (req.method === 'GET') return jsonResponse(types)
      types = [...RTYPES, mentor]
      return jsonResponse(mentor, 201)
    })
    renderSection()
    await userEvent.click(await screen.findByRole('button', { name: /add relationship/i }))
    await userEvent.type(screen.getByPlaceholderText(/find an entity/i), 'Sa')
    await userEvent.click(await screen.findByRole('button', { name: 'Sam' }))
    await userEvent.click(screen.getByRole('button', { name: 'New type' }))
    await userEvent.type(screen.getByLabelText('New relationship type'), 'mentor of')
    await userEvent.type(screen.getByLabelText('From the other end'), 'pupil of{Enter}')

    // Picked, with everything else as it was.
    await waitFor(() =>
      expect(screen.getByLabelText('relationship label')).toHaveTextContent('mentor of'),
    )
    expect(screen.queryByLabelText('New relationship type')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New type' })).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))
    await screen.findByText('Relationship added')
    expect(posts.map((p) => p.path)).toEqual([
      '/api/worlds/w1/relationships/types', '/api/worlds/w1/relationships',
    ])
    expect(posts[1].body).toMatchObject({
      relationship_type_id: 'rt-new', source_entity_id: FRODO.id, target_entity_id: SAM.id,
    })
  })

  it('removes a relationship', async () => {
    const fetchMock = stubApi({ rels: [REL('r1', 'rt-born', FRODO, SHIRE)] })
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await screen.findByRole('link', { name: 'The Shire' })
    await userEvent.click(screen.getByRole('button', { name: /remove relationship/i }))
    const urls = fetchMock.mock.calls.map((c) =>
      String(c[0] instanceof Request ? c[0].url : c[0]),
    )
    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'DELETE' && c[0].url.includes('/r1'),
      ),
    ).toBe(true)
    expect(urls.some((u) => u.includes('/relationships'))).toBe(true)
    expect(await screen.findByText('Relationship removed')).toBeInTheDocument()
  })

  it('edits mutable fields via PATCH', async () => {
    const fetchMock = stubApi({ rels: [REL('r1', 'rt-born', FRODO, SHIRE)] })
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await screen.findByRole('link', { name: 'The Shire' })
    await userEvent.click(screen.getByRole('button', { name: /edit relationship/i }))
    await userEvent.type(screen.getByLabelText(/note/i), 'met at Bag End')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
    const patch = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'PATCH')
    expect(patch).toBeDefined()
    expect(patch!.url).toContain('/r1')
    const body = await patch!.clone().json()
    expect(body.note).toBe('met at Bag End')
  })

  it('sends dates only when they change', async () => {
    const fetchMock = stubApi({
      rels: [{
        ...REL('r1', 'rt-born', FRODO, SHIRE),
        start_era_id: 'era-1', start_year: 500, end_era_id: 'era-1', end_year: 510,
      }],
    })
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    const save = async (label: RegExp, typed: string) => {
      fetchMock.mockClear()
      await userEvent.click(await screen.findByRole('button', { name: /edit relationship/i }))
      const input = screen.getAllByLabelText(label).at(-1)!
      await userEvent.clear(input)
      await userEvent.type(input, typed)
      await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: /^save$/i })).not.toBeInTheDocument(),
      )
      const patch = fetchMock.mock.calls
        .map((c) => c[0])
        .find((arg): arg is Request => arg instanceof Request && arg.method === 'PATCH')
      return patch!.clone().json()
    }

    expect(await save(/note/i, 'met at Bag End')).toEqual({
      note: 'met at Bag End', weight: null, tags: [],
    })
    expect(await save(/year/i, '520')).toEqual({
      start_era_id: 'era-1', start_year: 500, start_month: null, start_day: null,
      end_era_id: 'era-1', end_year: 520, end_month: null, end_day: null,
      note: '', weight: null, tags: [],
    })
  })

  it('blocks add-submit and shows an error on a non-numeric weight, without calling the API', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await userEvent.click(await screen.findByRole('button', { name: /add relationship/i }))
    await userEvent.click(screen.getByLabelText(/label/i))
    await userEvent.click(await screen.findByRole('option', { name: 'born in' }))
    await userEvent.type(screen.getByPlaceholderText(/find an entity/i), 'Sa')
    await userEvent.click(await screen.findByRole('button', { name: 'Sam' }))
    await userEvent.click(screen.getByRole('button', { name: /dates, note, weight, tags/i }))
    await userEvent.type(screen.getByLabelText('Weight'), 'abc')
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))

    expect(await screen.findByText(/weight must be a whole number/i)).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some((c) => c[0] instanceof Request && c[0].method === 'POST'),
    ).toBe(false)
  })

  it('blocks edit-submit and shows an error on a non-numeric year, without calling the API', async () => {
    const fetchMock = stubApi({ rels: [REL('r1', 'rt-born', FRODO, SHIRE)] })
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await screen.findByRole('link', { name: 'The Shire' })
    await userEvent.click(screen.getByRole('button', { name: /edit relationship/i }))
    await userEvent.type(within(screen.getByTestId('date-start')).getByLabelText('Year'), 'abc')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    expect(await screen.findByText(/date parts must be numbers/i)).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some((c) => c[0] instanceof Request && c[0].method === 'PATCH'),
    ).toBe(false)
  })

  it('surfaces duplicate-link 409s', async () => {
    vi.stubGlobal('fetch', stubApi({ createStatus: 409 }))
    renderSection()
    await userEvent.click(await screen.findByRole('button', { name: /add relationship/i }))
    await userEvent.click(screen.getByLabelText(/label/i))
    await userEvent.click(await screen.findByRole('option', { name: 'born in' }))
    await userEvent.type(screen.getByPlaceholderText(/find an entity/i), 'Sa')
    await userEvent.click(await screen.findByRole('button', { name: 'Sam' }))
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))
    expect(
      await screen.findByText(/already linked with this type/i),
    ).toBeInTheDocument()
  })

  it('shows the public-page fallback copy to viewers when there are no relationships', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderSection(false)
    expect(await screen.findByText('No relationships to show.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /add relationship/i })).not.toBeInTheDocument()
  })

  it('does not show the viewer fallback copy to editors, even when empty — shows an editor empty state instead', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderSection(true)
    await screen.findByRole('button', { name: /add relationship/i })
    expect(screen.queryByText(/no relationships to show/i)).not.toBeInTheDocument()
    expect(
      await screen.findByText(/no relationships yet — add the first connection/i),
    ).toBeInTheDocument()
  })

  it('renders the relationship row weight as a demystified "Weight N" chip', async () => {
    vi.stubGlobal('fetch', stubApi({
      rels: [{ ...REL('r1', 'rt-born', FRODO, SHIRE), weight: 5 }],
    }))
    renderSection()
    await screen.findByRole('link', { name: 'The Shire' })
    expect(screen.getByText('Weight 5')).toBeInTheDocument()
    expect(screen.queryByText('w5')).not.toBeInTheDocument()
  })

  it('shows the real note text inline instead of hiding it behind a title tooltip', async () => {
    vi.stubGlobal('fetch', stubApi({
      rels: [{ ...REL('r1', 'rt-born', FRODO, SHIRE), note: 'met at Bag End' }],
    }))
    renderSection()
    await screen.findByRole('link', { name: 'The Shire' })
    const noteEl = screen.getByText('met at Bag End')
    expect(noteEl).toBeInTheDocument()
    expect(noteEl).not.toHaveAttribute('title')
    expect(screen.queryByText('note', { selector: 'span' })).not.toBeInTheDocument()
  })

  it('renders relationship tags as Chip pills, not hand-rolled spans', async () => {
    vi.stubGlobal('fetch', stubApi({
      rels: [{ ...REL('r1', 'rt-born', FRODO, SHIRE), tags: [{ id: 'tag-1', name: 'alliance' }] }],
    }))
    renderSection()
    await screen.findByRole('link', { name: 'The Shire' })
    const tagEl = screen.getByText('#alliance')
    expect(tagEl).toBeInTheDocument()
    expect(tagEl.className).toContain('border-hairline')
    expect(tagEl.className).not.toContain('bg-ink/5')
  })

  it('hides the empty state when the add form is open', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    // Wait for the empty state to appear
    await screen.findByText(/no relationships yet — add the first connection/i)
    // Click the Add button
    await userEvent.click(screen.getByRole('button', { name: /add relationship/i }))
    // Verify the empty state text is gone
    expect(screen.queryByText(/no relationships yet — add the first connection/i)).not.toBeInTheDocument()
    // Verify the form is visible
    expect(screen.getByLabelText(/label/i)).toBeInTheDocument()
  })

  it('labels the weight input visibly and pins the tie-strength hint copy', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await userEvent.click(await screen.findByRole('button', { name: /add relationship/i }))
    await userEvent.click(screen.getByRole('button', { name: /dates, note, weight, tags/i }))

    const weightInput = screen.getByLabelText('Weight')
    expect(document.querySelector(`label[for="${weightInput.id}"]`)).toHaveTextContent('Weight')
    expect(
      screen.getByText('Tie strength — heavier ties pull nodes closer in the graph.'),
    ).toBeInTheDocument()
  })

  it('notes when more relationships exist than are listed', async () => {
    vi.stubGlobal('fetch', stubApi({
      rels: [
        REL('r1', 'rt-born', FRODO, SHIRE),
        REL('r2', 'rt-born', SAM, FRODO),
        REL('r3', 'rt-ally', SAM, FRODO),
      ],
      total: 250,
    }))
    renderSection()
    await screen.findByRole('link', { name: 'The Shire' })
    expect(
      await screen.findByText(/showing the first 3 of 250 relationships/i),
    ).toBeInTheDocument()
  })
})
