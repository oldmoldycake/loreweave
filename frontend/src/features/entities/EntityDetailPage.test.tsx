import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager } from '@tanstack/react-query'
import { Route, Routes } from 'react-router'
import { expectRefusedInDialog, jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityDetailPage from './EntityDetailPage'
import { getEntityOptions, getEntityQueryKey } from '../../api/generated/@tanstack/react-query.gen'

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
        role: 'owner', published: true, created_at: '2026-07-12T12:00:00Z',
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
})

describe('EntityDetailPage, who can see the entity', () => {
  const VISIBLE = 'Visible to public. Hide from public'
  const LATER = 'Visible once published. Hide from public'
  const HIDDEN = 'Hidden from public. Stop hiding'

  function stubVisibility({
    published = true,
    hidden = false,
    patch,
    world,
  }: {
    published?: boolean
    hidden?: boolean
    patch?: () => Promise<Response>
    world?: Promise<Response>
  } = {}) {
    const base = stubApi().getMockImplementation()!
    let stored = { ...FRODO, hidden_from_public: hidden }
    const api = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : null
      const url = String(req ? req.url : input)
      if (url.endsWith('/api/worlds/w1'))
        return (
          world ??
          jsonResponse({ id: 'w1', name: 'Aria', slug: 'aria', role: 'owner', published })
        )
      if (req?.method === 'PATCH' && url.endsWith('/e-frodo')) {
        if (patch) {
          const response = await patch()
          if (response.ok) stored = await response.clone().json()
          return response
        }
        stored = { ...stored, ...(await req.clone().json()) }
        return jsonResponse(stored)
      }
      if (url.endsWith('/entities/e-frodo')) return jsonResponse(stored)
      return base(input)
    })
    vi.stubGlobal('fetch', api)
    return api
  }

  const patches = (api: ReturnType<typeof stubVisibility>) =>
    api.mock.calls.filter((c) => c[0] instanceof Request && c[0].method === 'PATCH')

  function hold() {
    let answer!: (r: Response) => void
    const held = new Promise<Response>((resolve) => {
      answer = resolve
    })
    return { held, answer }
  }

  it.each([
    [true, false, VISIBLE, 'Visible to public', 'eye'],
    [false, false, LATER, 'Visible once published', 'eye'],
    [true, true, HIDDEN, 'Hidden from public', 'eye-off'],
    [false, true, HIDDEN, 'Hidden from public', 'eye-off'],
  ])('published %s, hidden %s: says so', async (published, hidden, name, words, icon) => {
    stubVisibility({ published, hidden })
    renderPage()
    const button = await screen.findByRole('button', { name })
    expect(button).toHaveTextContent(words)
    expect(button).not.toHaveAttribute('aria-pressed')
    expect(button.querySelector('svg')).toHaveClass(`tabler-icon-${icon}`)
  })

  it('claims nothing until it knows whether the world is published', async () => {
    const { held, answer } = hold()
    stubVisibility({ world: held })
    renderPage()
    await screen.findByRole('heading', { name: 'Frodo' })
    expect(screen.queryByText(/visible|hidden from public/i)).toBeNull()

    answer(jsonResponse({ id: 'w1', name: 'Aria', slug: 'aria', role: 'owner', published: true }))
    expect(await screen.findByRole('button', { name: VISIBLE })).toBeInTheDocument()
  })

  it.each([
    [true, false, VISIBLE, HIDDEN, 'Frodo hidden from public'],
    [false, false, LATER, HIDDEN, 'Frodo hidden from public'],
    [true, true, HIDDEN, VISIBLE, 'Frodo visible to public'],
    [false, true, HIDDEN, LATER, 'Frodo visible once the world is published'],
  ])(
    'published %s, hidden %s: confirms the change',
    async (published, hidden, before, after, message) => {
      const api = stubVisibility({ published, hidden })
      renderPage()
      await userEvent.click(await screen.findByRole('button', { name: before }))

      expect(await screen.findByRole('button', { name: after })).toBeInTheDocument()
      expect(await screen.findByText(message)).toBeInTheDocument()
      expect(await (patches(api)[0][0] as Request).clone().json()).toEqual({
        hidden_from_public: !hidden,
      })
    },
  )

  it('asks again for the world, which counts its hidden entities', async () => {
    const api = stubVisibility()
    renderPage()
    const button = await screen.findByRole('button', { name: VISIBLE })
    api.mockClear()
    await userEvent.click(button)
    await screen.findByText('Frodo hidden from public')
    const asked = () => api.mock.calls.map(([input]) => String(input.url ?? input))
    await waitFor(() => expect(asked()).toContainEqual(expect.stringMatching(/worlds\/w1$/)))
  })

  it('keeps its words and the focus while saving, and takes no second press', async () => {
    const { held, answer } = hold()
    const api = stubVisibility({ patch: () => held })
    renderPage()
    const button = await screen.findByRole('button', { name: VISIBLE })
    button.focus()

    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'))
    // A disabled button would drop the focus in a browser.
    expect(button).not.toBeDisabled()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(button)
    expect(patches(api)).toHaveLength(1)
    expect(button).toHaveAccessibleName(VISIBLE)
    expect(button).toHaveFocus()

    answer(jsonResponse({ ...FRODO, hidden_from_public: true }))
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'false'))
    expect(button).toHaveAccessibleName(HIDDEN)
    expect(button).toHaveFocus()
  })

  it('stays as it was when the server refuses, and says why', async () => {
    stubVisibility({ patch: async () => jsonResponse({ detail: 'Not now' }, 409) })
    renderPage()
    const button = await screen.findByRole('button', { name: VISIBLE })
    await userEvent.click(button)

    expect(await screen.findByText('Not now')).toBeInTheDocument()
    expect(button).toHaveAccessibleName(VISIBLE)
    expect(button).toHaveFocus()
    expect(screen.queryByText(/^Frodo (hidden|visible)/)).toBeNull()
  })

  it('announces why the server refused, and ties it to the button', async () => {
    stubVisibility({ patch: async () => jsonResponse({ detail: 'Not now' }, 409) })
    renderPage()
    const button = await screen.findByRole('button', { name: VISIBLE })
    // It has to be there before the text arrives, or nothing is read out.
    const alert = screen.getByRole('alert')
    await userEvent.click(button)

    await waitFor(() => expect(alert).toHaveTextContent('Not now'))
    expect(button).toHaveAccessibleDescription('Not now')
  })

  it('is not undone by a fetch that was already under way', async () => {
    const { held, answer } = hold()
    const api = stubVisibility()
    const { queryClient } = renderPage()
    const button = await screen.findByRole('button', { name: VISIBLE })
    const server = api.getMockImplementation()!
    // The next fetch of the entity is slow, and was asked before the change.
    // Later ones aren't answered, so only the change's own answer can show.
    let fetches = 0
    api.mockImplementation((input: Request) => {
      if (input.method !== 'GET' || !input.url.endsWith('/entities/e-frodo'))
        return server(input)
      return ++fetches === 1 ? held : new Promise<Response>(() => {})
    })
    const queryKey = getEntityQueryKey({ path: { world_id: 'w1', entity_id: 'e-frodo' } })
    act(() => void queryClient.invalidateQueries({ queryKey }))
    await waitFor(() => expect(fetches).toBe(1))

    await userEvent.click(button)
    await waitFor(() => expect(button).toHaveAccessibleName(HIDDEN))
    // What that fetch was for is asked again.
    await waitFor(() => expect(fetches).toBe(2))
    answer(jsonResponse(FRODO))
    await act(() => new Promise((done) => setTimeout(done, 20)))
    expect(button).toHaveAccessibleName(HIDDEN)
  })

  it('is not undone by such a fetch after the page is left', async () => {
    const save = hold()
    const old = hold()
    const api = stubVisibility({ patch: () => save.held })
    const { router, queryClient } = renderPage()
    await userEvent.click(await screen.findByRole('button', { name: VISIBLE }))
    await act(() => router.navigate('/worlds/w1/entities/e-copy'))
    // Asked for by something that doesn't watch it, before the change is saved.
    const server = api.getMockImplementation()!
    api.mockImplementation((input: Request) =>
      input.url.endsWith('/entities/e-frodo') && input.method === 'GET'
        ? old.held
        : server(input),
    )
    const query = getEntityOptions({ path: { world_id: 'w1', entity_id: 'e-frodo' } })
    void queryClient.fetchQuery({ ...query, staleTime: 0 }).catch(() => {})

    save.answer(jsonResponse({ ...FRODO, hidden_from_public: true }))
    await screen.findByText('Frodo hidden from public')
    old.answer(jsonResponse(FRODO))
    await act(() => new Promise((done) => setTimeout(done, 20)))

    expect(queryClient.getQueryData(query.queryKey)).toMatchObject({ hidden_from_public: true })
  })
})

describe('EntityDetailPage, when another entity is opened', () => {
  /** Every change of `refused` is held until it is answered. */
  function stubTwo(refused: 'PATCH' | '/duplicate') {
    let answer!: (r: Response) => void
    const held = new Promise<Response>((resolve) => {
      answer = resolve
    })
    const base = stubApi().getMockImplementation()!
    const hidden = new Set<string>()
    const entity = (id: string) => ({
      ...FRODO,
      id,
      name: id === 'e-copy' ? 'Frodo (copy)' : 'Frodo',
      hidden_from_public: hidden.has(id),
    })
    const api = vi.fn().mockImplementation(async (req: Request) => {
      const id = /\/entities\/(e-frodo|e-copy)$/.exec(req.url)?.[1]
      if (req.url.endsWith('/e-frodo/duplicate') && refused === '/duplicate') return held
      if (!id) return base(req)
      if (req.method === 'PATCH') {
        if (id === 'e-frodo' && refused === 'PATCH') {
          const response = await held
          if (response.ok) hidden.add(id)
          return response
        }
        hidden.add(id)
      }
      return jsonResponse(entity(id))
    })
    vi.stubGlobal('fetch', api)
    return { api, answer }
  }

  const button = () => screen.findByRole('button', { name: /^Visible to public/ })

  async function openCopy(router: ReturnType<typeof renderPage>['router']) {
    await act(() => router.navigate('/worlds/w1/entities/e-copy'))
    await screen.findByRole('heading', { name: 'Frodo (copy)' })
  }

  it('saves this one while the other is still being saved', async () => {
    const { api, answer } = stubTwo('PATCH')
    const { router, queryClient } = renderPage()
    await userEvent.click(await button())
    await openCopy(router)

    const here = await button()
    expect(here).toHaveAttribute('aria-disabled', 'false')
    await userEvent.click(here)
    await waitFor(() => expect(here).toHaveAccessibleName(/^Hidden from public/))
    expect(
      api.mock.calls.filter((c) => (c[0] as Request).method === 'PATCH'),
    ).toHaveLength(2)

    answer(jsonResponse({ ...FRODO, hidden_from_public: true }))
    expect(await screen.findByText('Frodo hidden from public')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Frodo (copy)' })).toBeInTheDocument()
    expect(
      queryClient.getQueryData(
        getEntityQueryKey({ path: { world_id: 'w1', entity_id: 'e-frodo' } }),
      ),
    ).toMatchObject({ hidden_from_public: true })
  })

  it('names the other one when its change is refused later', async () => {
    const { answer } = stubTwo('PATCH')
    const { router } = renderPage()
    await userEvent.click(await button())
    await openCopy(router)

    answer(jsonResponse({ detail: 'Not now' }, 409))
    expect(
      await screen.findByText('Could not update visibility of Frodo: Not now'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Not now')).toBeNull()
    expect(await button()).not.toHaveAccessibleDescription()
  })

  it('leaves a refusal behind with the entity it is about', async () => {
    const { answer } = stubTwo('PATCH')
    const { router } = renderPage()
    await userEvent.click(await button())
    answer(jsonResponse({ detail: 'Not now' }, 409))
    await screen.findByText('Not now')
    // Said where it happened, and not a second time.
    expect(screen.queryByText(/could not update visibility of/i)).toBeNull()

    await openCopy(router)
    expect(screen.queryByText('Not now')).toBeNull()
  })

  it('does the same for a copy that is refused', async () => {
    const { answer } = stubTwo('/duplicate')
    const { router } = renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Duplicate' }))
    await openCopy(router)
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeEnabled()

    answer(jsonResponse({ detail: 'Not now' }, 409))
    expect(await screen.findByText('Could not duplicate Frodo: Not now')).toBeInTheDocument()
    expect(screen.queryByText('Not now')).toBeNull()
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
