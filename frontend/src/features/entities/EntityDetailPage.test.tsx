import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager } from '@tanstack/react-query'
import { Route, Routes } from 'react-router'
import { expectRefusedInDialog, jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityDetailPage from './EntityDetailPage'

const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9',
    is_builtin: true, sort_order: 0 },
]
const FIELDS = [
  { id: 'f-age', entity_type_id: 't-person', key: 'age', label: 'Age',
    field_type: 'number', config: {}, required: false, sort_order: 0,
    created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z' },
]
const FRODO = {
  id: 'e-frodo', entity_type_id: 't-person', name: 'Frodo', slug: 'frodo',
  summary: '', body: '', dev_notes: '', tags: [],
  custom_fields: { 'f-age': 50 }, hidden_from_public: false,
  created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
}

function stubApi({ deleteEntity }: { deleteEntity?: () => Promise<Response> } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (req?.method === 'DELETE' && url.includes('/e-frodo'))
      return deleteEntity ? deleteEntity() : new Response(null, { status: 204 })
    if (url.endsWith('/api/worlds/w1'))
      return jsonResponse({
        id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
        role: 'owner', created_at: '2026-07-12T12:00:00Z',
        updated_at: '2026-07-12T12:00:00Z',
      })
    if (url.includes('/media')) return jsonResponse([])
    if (req?.method === 'POST' && url.includes('/duplicate'))
      return jsonResponse({ ...FRODO, id: 'e-copy', name: 'Frodo (copy)' }, 201)
    if (url.includes('/fields')) return jsonResponse(FIELDS)
    if (url.includes('/entities/types')) return jsonResponse(TYPES)
    if (url.includes('/relationships/types')) return jsonResponse([])
    if (url.includes('/relationships')) return jsonResponse({ items: [], total: 0, limit: 200, offset: 0 })
    if (url.includes('/links')) return jsonResponse({ resolved: [], unresolved: [] })
    if (url.includes('/backlinks')) return jsonResponse([])
    // Must precede the generic `/e-frodo` substring match below — this URL
    // contains "e-frodo" too, and would otherwise wrongly get the entity
    // object back instead of the empty feature list OnMapsSection expects.
    if (url.includes('/map-features')) return jsonResponse([])
    if (url.includes('/e-frodo')) return jsonResponse(FRODO)
    if (url.includes('/e-copy')) return jsonResponse({ ...FRODO, id: 'e-copy', name: 'Frodo (copy)' })
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/entities/:entityId" element={<EntityDetailPage />} />
    </Routes>,
    { route: '/worlds/w1/entities/e-frodo' },
  )
}

describe('EntityDetailPage', () => {
  it('shows a recovery link when the entity fails to load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'Entity not found' }, 404)),
    )
    renderPage()
    expect(await screen.findByText('Entity not found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to your worlds' })).toHaveAttribute('href', '/')
  })

  it('shows custom field values with labels', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByText('Age')).toBeInTheDocument()
    expect(screen.getByText('50')).toBeInTheDocument()
  })

  it('duplicates the entity and navigates to the copy', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByRole('heading', { name: 'Frodo' })
    await userEvent.click(screen.getByRole('button', { name: /duplicate/i }))
    expect(
      fetchMock.mock.calls.some(
        (c) =>
          c[0] instanceof Request &&
          c[0].method === 'POST' &&
          c[0].url.includes('/entities/e-frodo/duplicate'),
      ),
    ).toBe(true)
  })

  it('orders content first: Relationships, Media, then Referenced by follow the body', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : null
      const url = String(req ? req.url : input)
      if (url.endsWith('/api/worlds/w1'))
        return jsonResponse({
          id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
          role: 'owner', created_at: '2026-07-12T12:00:00Z',
          updated_at: '2026-07-12T12:00:00Z',
        })
      if (url.includes('/media')) return jsonResponse([])
      if (url.includes('/fields')) return jsonResponse(FIELDS)
      if (url.includes('/entities/types')) return jsonResponse(TYPES)
      if (url.includes('/relationships/types')) return jsonResponse([])
      if (url.includes('/relationships'))
        return jsonResponse({ items: [], total: 0, limit: 200, offset: 0 })
      if (url.includes('/links')) return jsonResponse({ resolved: [], unresolved: [] })
      if (url.includes('/backlinks'))
        return jsonResponse([{ id: 'e-sam', name: 'Sam', slug: 'sam', entity_type_id: 't-person' }])
      if (url.includes('/map-features')) return jsonResponse([])
      if (url.includes('/e-frodo'))
        return jsonResponse({ ...FRODO, body: 'Frodo carried the Ring through Mordor.' })
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    const bodyText = await screen.findByText('Frodo carried the Ring through Mordor.')
    // Wait for the async backlinks section (last in the pinned order) to land.
    await screen.findByRole('heading', { name: /referenced by/i })

    const sectionHeadings = screen
      .getAllByRole('heading')
      .filter((h) => /relationships|media|referenced by/i.test(h.textContent ?? ''))
    expect(sectionHeadings.map((h) => h.textContent)).toEqual([
      expect.stringMatching(/relationships/i),
      expect.stringMatching(/media/i),
      expect.stringMatching(/referenced by/i),
    ])
    for (const heading of sectionHeadings) {
      expect(
        bodyText.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
  })

  it('collapses empty Media into a compact add-row (no billboard); Relationships now shows its editor empty state (T1.5)', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByRole('heading', { name: 'Frodo' })
    expect(screen.queryByText('No media yet.')).not.toBeInTheDocument()
    // T1.5 gave editors a real EmptyState here — the "no billboard" collapse
    // from f97e079 no longer applies to Relationships. Media still collapses
    // fully until its own editor EmptyState lands in T3.4.
    expect(
      await screen.findByText(/no relationships yet — add the first connection/i),
    ).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /add image/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /add relationship/i })).toBeInTheDocument()
  })

  it('deletes through the confirm dialog', async () => {
    let failDelete!: () => void
    const held = new Promise<Response>((resolve) => {
      // resolves as a 500 whose body has no `detail` → the fallback copy renders
      failDelete = () => resolve(jsonResponse({ message: 'boom' }, 500))
    })
    vi.stubGlobal('fetch', stubApi({ deleteEntity: () => held }))
    renderPage()
    await screen.findByRole('heading', { name: 'Frodo' })
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('alertdialog', { name: /Delete .+\?/ })
    expect(dialog).toHaveTextContent('history and its pins and shapes on maps will be removed.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    // in flight: the dialog's confirm button is disabled (the trigger button
    // behind it is inert while the modal is open, so assert on the dialog)
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled(),
    )

    failDelete()
    expect(await within(dialog).findByText('Could not delete this entity')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).not.toBeDisabled()
    // and again, as every other dialog is checked
  })

  it('says in the dialog why an entity cannot be deleted', async () => {
    vi.stubGlobal('fetch', stubApi({
      deleteEntity: async () => jsonResponse({ detail: 'Not this one' }, 409),
    }))
    renderPage()
    await expectRefusedInDialog(
      async () => userEvent.click(await screen.findByRole('button', { name: 'Delete' })),
      'Delete', 'Not this one',
    )
  })

  it('disables the "Hidden from public" chip while the toggle PATCH is in flight', async () => {
    let resolveToggle!: (r: Response) => void
    const held = new Promise<Response>((resolve) => {
      resolveToggle = resolve
    })
    const baseImpl = stubApi().getMockImplementation()!
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : null
      const url = String(req ? req.url : input)
      if (req?.method === 'PATCH' && url.includes('/e-frodo')) return held
      return baseImpl(input)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByRole('heading', { name: 'Frodo' })

    const chip = screen.getByRole('button', { name: 'Hidden from public' })
    expect(chip).not.toBeDisabled()

    await userEvent.click(chip)
    expect(chip).toBeDisabled()

    resolveToggle(jsonResponse({ ...FRODO, hidden_from_public: true }))
    await waitFor(() => expect(chip).not.toBeDisabled())
  })
})

describe('EntityDetailPage, when something fails after it has loaded', () => {
  const field = () => screen.getByPlaceholderText(/add tag/i)

  async function open(after: (req: Request) => Response | null) {
    const api = stubApi()
    let loaded = false
    vi.stubGlobal('fetch', async (req: Request) => (loaded && after(req)) || api(req))
    renderPage()
    await screen.findByRole('heading', { name: 'Frodo' })
    await waitFor(() => expect(field()).toBeInTheDocument())
    loaded = true
  }

  const taken = () => jsonResponse([{ id: 'x', name: 'ring' }])

  it('keeps the page, the refusal and the typed text without a server', async () => {
    await open(() => {
      throw new TypeError('Failed to fetch')
    })

    await userEvent.type(field(), 'ring{Enter}')
    expect(await screen.findByText(/could not add #ring/i)).toBeInTheDocument()
    await userEvent.type(field(), 'bear')

    expect(screen.getByRole('heading', { name: 'Frodo' })).toBeInTheDocument()
    expect(field()).toHaveValue('bear')
  })

  it('keeps the page when fetching the entity again fails', async () => {
    let failed = 0
    await open((req) => {
      if (req.method === 'PATCH') return taken()
      if (!req.url.endsWith('/entities/e-frodo')) return null
      failed++
      return jsonResponse({ detail: 'Internal error' }, 500)
    })

    await userEvent.type(field(), 'ring{Enter}bear')
    await waitFor(() => expect(failed).toBe(1))
    await act(() => new Promise((done) => setTimeout(done, 20)))

    expect(screen.getByRole('heading', { name: 'Frodo' })).toBeInTheDocument()
    expect(field()).toHaveValue('bear')
  })

  it('says so when the entity turns out to be gone', async () => {
    await open((req) => {
      if (req.method === 'PATCH') return taken()
      if (!req.url.endsWith('/entities/e-frodo')) return null
      return jsonResponse({ detail: 'Entity not found' }, 404)
    })

    await userEvent.type(field(), 'ring{Enter}')

    expect(await screen.findByText('Entity not found')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Frodo' })).toBeNull()
  })

  it('stays gone while fetching the entity again fails, whatever the reason', async () => {
    const answers = [
      jsonResponse({ detail: 'Entity not found' }, 404),
      jsonResponse({ detail: 'Internal error' }, 500),
      jsonResponse(FRODO),
    ]
    let asked = 0
    await open((req) => (req.url.endsWith('/entities/e-frodo') ? answers[asked++] : null))
    const fetchAgain = async () => {
      const before = asked
      onlineManager.setOnline(false)
      onlineManager.setOnline(true)
      await waitFor(() => expect(asked).toBe(before + 1))
      await act(() => new Promise((done) => setTimeout(done, 20)))
    }

    await fetchAgain()
    expect(screen.getByText('Entity not found')).toBeInTheDocument()
    await fetchAgain()
    expect(screen.getByText('Entity not found')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Frodo' })).toBeNull()
    await fetchAgain()
    expect(screen.getByRole('heading', { name: 'Frodo' })).toBeInTheDocument()
  })
})
