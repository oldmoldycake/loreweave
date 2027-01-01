import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { expectRefusedInDialog, jsonResponse, renderWithProviders } from '../../test/helpers'
import { ToastProvider } from '../../components/ui'
import {
  getTimelineQueryKey,
  listEntitiesQueryKey,
  listRelationshipsQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import CalendarsSection from './CalendarsSection'

const SIMPLE = {
  id: 'c1', name: 'Simple Reckoning', description: '', anchor_day_offset: 0,
  epoch_weekday: 0, is_active: true,
  eras: [
    { id: 'e0', position: 0, name: 'Before Epoch', abbreviation: 'BE',
      year_count: null, counts_backward: true },
    { id: 'e1', position: 1, name: 'Common Epoch', abbreviation: 'CE',
      year_count: null, counts_backward: false },
  ],
  months: Array.from({ length: 12 }, (_, i) => ({
    id: `m${i}`, position: i, name: `Month ${i + 1}`, day_count: 31,
    is_intercalary: false,
  })),
  weekdays: ['Firstday', 'Secondday', 'Thirdday', 'Fourthday', 'Fifthday',
             'Sixthday', 'Seventhday'],
  leap_rules: [],
}
const TALLY = {
  ...SIMPLE, id: 'c2', name: 'Tally of the Weave', is_active: false,
  eras: [{ id: 'e9', position: 0, name: 'First Weave', abbreviation: 'FW',
           year_count: null, counts_backward: false }],
}

function stubApi({ activateStatus = 200, patchStatus = 200, converted = 12 } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (req?.method === 'POST' && url.endsWith('/activate')) {
      if (activateStatus !== 200)
        return jsonResponse(
          { detail: '3 stored dates cannot be represented in this calendar' },
          activateStatus,
        )
      return jsonResponse(
        { calendar: { ...TALLY, is_active: true }, converted_dates: converted },
      )
    }
    if (req?.method === 'POST' && url.endsWith('/calendars'))
      return jsonResponse(TALLY, 201)
    if (req?.method === 'PATCH') {
      if (patchStatus !== 200)
        return jsonResponse(
          { detail: 'Invalid calendar configuration' },
          patchStatus,
        )
      return jsonResponse(SIMPLE)
    }
    if (req?.method === 'DELETE') return new Response(null, { status: 204 })
    if (url.includes('/calendars')) return jsonResponse([SIMPLE, TALLY])
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

const renderSection = (isOwner = true) =>
  renderWithProviders(<CalendarsSection worldId="w1" isOwner={isOwner} />)

// Activation rewrites every stored entity/relationship date server-side, so
// the invalidation assertion needs a QueryClient the test can inspect —
// renderWithProviders() keeps its client private, so build one locally.
function renderSectionWithClient(isOwner = true) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter>
          <CalendarsSection worldId="w1" isOwner={isOwner} />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
  return queryClient
}

describe('CalendarsSection', () => {
  it('lists calendars with the active badge; hides management from non-owners', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderSection(false)
    expect(await screen.findByText('Simple Reckoning')).toBeInTheDocument()
    expect(screen.getByText('active')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /new calendar/i })).not.toBeInTheDocument()
  })

  it.each([[12, '12 dates'], [1, '1 date']])('activates with confirmation and shows the converted count (%i)', async (converted, count) => {
    vi.stubGlobal('fetch', stubApi({ converted }))
    renderSection()
    await userEvent.click(
      await screen.findByRole('button', { name: /activate Tally of the Weave/i }),
    )
    const dialog = await screen.findByRole('alertdialog', {
      name: /Activate Tally of the Weave\?/,
    })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Activate' }))
    expect(
      await screen.findByText(`Calendar activated — ${count} converted.`),
    ).toBeInTheDocument()
  })

  it('invalidates entities, relationships and timeline caches on activate — the conversion rewrites every stored date', async () => {
    vi.stubGlobal('fetch', stubApi())
    const queryClient = renderSectionWithClient()
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    await userEvent.click(
      await screen.findByRole('button', { name: /activate Tally of the Weave/i }),
    )
    const dialog = await screen.findByRole('alertdialog', {
      name: /Activate Tally of the Weave\?/,
    })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Activate' }))
    await screen.findByText(/12 dates converted/i)
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: listEntitiesQueryKey({ path: { world_id: 'w1' } }),
    })
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: listRelationshipsQueryKey({ path: { world_id: 'w1' } }),
    })
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: getTimelineQueryKey({ path: { world_id: 'w1' } }),
    })
  })

  it('says in the dialog why a calendar cannot be activated', async () => {
    vi.stubGlobal('fetch', stubApi({ activateStatus: 409 }))
    renderSection()
    await expectRefusedInDialog(
      async () =>
        userEvent.click(
          await screen.findByRole('button', { name: /activate Tally of the Weave/i }),
        ),
      'Activate', '3 stored dates cannot be represented in this calendar',
    )
  })

  it('says in the dialog why a calendar cannot be deleted', async () => {
    const api = stubApi()
    vi.stubGlobal('fetch', async (req: Request) =>
      req.method === 'DELETE' ? jsonResponse({ detail: 'Not this one' }, 409) : api(req),
    )
    renderSection()
    await expectRefusedInDialog(
      async () =>
        userEvent.click(
          await screen.findByRole('button', { name: /delete Tally of the Weave/i }),
        ),
      'Delete', 'Not this one',
    )
  })

  it('opens the editor prefilled and PATCHes the full definition', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderSection()
    await userEvent.click(
      await screen.findByRole('button', { name: /edit Simple Reckoning/i }),
    )
    const name = await screen.findByLabelText('Calendar name')
    expect(name).toHaveValue('Simple Reckoning')
    await userEvent.clear(name)
    await userEvent.type(name, 'Imperial Reckoning')
    await userEvent.click(screen.getByRole('button', { name: /save calendar/i }))
    const patch = fetchMock.mock.calls.find(
      (c) => c[0] instanceof Request && (c[0] as Request).method === 'PATCH',
    )
    expect(patch).toBeTruthy()
    const body = await ((patch![0] as Request).clone().json() as Promise<{
      name: string
      eras: { id?: string }[]
      months: { id?: string }[]
    }>)
    expect(body.name).toBe('Imperial Reckoning')
    // wholesale PATCH keeps era and month ids
    expect(body.eras[0].id).toBe('e0')
    expect(body.months[11].id).toBe('m11')
  })

  const STRANDED = '2 stored dates would become invalid — fix them first'

  it('says beside the Save button why a calendar cannot be saved', async () => {
    const api = stubApi()
    vi.stubGlobal('fetch', async (req: Request) =>
      req.method === 'PATCH' ? jsonResponse({ detail: STRANDED }, 409) : api(req),
    )
    renderSection()
    await userEvent.click(
      await screen.findByRole('button', { name: /edit Simple Reckoning/i }),
    )
    const save = await screen.findByRole('button', { name: /save calendar/i })
    await userEvent.click(save)
    expect(await within(save.parentElement!).findByText(STRANDED)).toBeInTheDocument()
    expect(screen.getAllByText(STRANDED)).toHaveLength(1)
  })

  it('does not say it about the calendar that is opened next', async () => {
    const api = stubApi()
    vi.stubGlobal('fetch', async (req: Request) =>
      ['PATCH', 'POST'].includes(req.method) ? jsonResponse({ detail: STRANDED }, 409) : api(req),
    )
    renderSection()
    const open = async (name: string) =>
      userEvent.click(await screen.findByRole('button', { name }))
    const refuse = async () => {
      await open('Save calendar')
      expect(await screen.findByText(STRANDED)).toBeInTheDocument()
    }
    await open('edit Simple Reckoning')
    await refuse()
    await open('edit Tally of the Weave')
    expect(screen.getByLabelText('Calendar name')).toHaveValue('Tally of the Weave')
    expect(screen.queryByText(STRANDED)).toBeNull()

    await open('Cancel')
    await open('New calendar')
    await userEvent.type(screen.getByLabelText('Calendar name'), 'Moons')
    await refuse()
    await open('edit Simple Reckoning')
    expect(screen.queryByText(STRANDED)).toBeNull()
  })

  it('knows a month it just added when the editor is opened again at once', async () => {
    const LEAP = { id: 'm12', position: 12, name: 'Leap', day_count: 1, is_intercalary: true }
    const bodies: { months: { id?: string }[] }[] = []
    const api = stubApi()
    vi.stubGlobal('fetch', async (req: Request) => {
      if (req.method === 'PATCH') {
        bodies.push(await req.json())
        return jsonResponse({ ...SIMPLE, months: [...SIMPLE.months, LEAP] })
      }
      // The list isn't fetched again before the editor opens.
      return bodies.length > 0 ? new Promise(() => {}) : api(req)
    })
    renderSection()
    const save = async () => {
      await userEvent.click(
        await screen.findByRole('button', { name: /edit Simple Reckoning/i }),
      )
      await userEvent.click(await screen.findByRole('button', { name: /save calendar/i }))
      await waitFor(() => expect(screen.queryByLabelText('Calendar name')).toBeNull())
    }
    await save()
    await save()
    const ids = SIMPLE.months.map((m) => m.id)
    expect(bodies.map((b) => b.months.map((m) => m.id))).toEqual([ids, [...ids, 'm12']])
  })

  it.each([
    ['Simple Reckoning', SIMPLE, true],
    ['Tally of the Weave', TALLY, false],
  ])('fetches dates again only if they are in it, after saving %s', async (name, calendar, refetched) => {
    const api = stubApi()
    vi.stubGlobal('fetch', async (req: Request) =>
      req.method === 'PATCH' ? jsonResponse(calendar) : api(req),
    )
    const queryClient = renderSectionWithClient()
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    await userEvent.click(await screen.findByRole('button', { name: `edit ${name}` }))
    await userEvent.click(await screen.findByRole('button', { name: /save calendar/i }))
    await screen.findByText('Calendar saved')
    for (const key of [listEntitiesQueryKey, listRelationshipsQueryKey, getTimelineQueryKey]) {
      const call = { queryKey: key({ path: { world_id: 'w1' } }) }
      if (refetched) expect(invalidateSpy).toHaveBeenCalledWith(call)
      else expect(invalidateSpy).not.toHaveBeenCalledWith(call)
    }
  })

  it('deletes only non-active calendars', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderSection()
    expect(await screen.findByRole('button', { name: /delete Tally of the Weave/i }))
      .toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /delete Simple Reckoning/i }))
      .not.toBeInTheDocument()
  })

  describe('Cancel', () => {
    it('closes the new-calendar builder without calling the API', async () => {
      const fetchMock = stubApi()
      vi.stubGlobal('fetch', fetchMock)
      renderSection()
      await userEvent.click(await screen.findByRole('button', { name: /new calendar/i }))
      await userEvent.type(await screen.findByLabelText('Calendar name'), 'Throwaway')
      const callsBeforeCancel = fetchMock.mock.calls.length
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByLabelText('Calendar name')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: /new calendar/i })).toBeInTheDocument()
      // No POST/PATCH slipped through — only the reads issued on mount/list refresh.
      const mutating = fetchMock.mock.calls
        .slice(callsBeforeCancel)
        .filter((c) => c[0] instanceof Request && (c[0] as Request).method !== 'GET')
      expect(mutating).toHaveLength(0)
    })

    it('closes the edit builder without calling the API', async () => {
      const fetchMock = stubApi()
      vi.stubGlobal('fetch', fetchMock)
      renderSection()
      await userEvent.click(
        await screen.findByRole('button', { name: /edit Simple Reckoning/i }),
      )
      const name = await screen.findByLabelText('Calendar name')
      await userEvent.clear(name)
      await userEvent.type(name, 'Renamed Reckoning')
      const callsBeforeCancel = fetchMock.mock.calls.length
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByLabelText('Calendar name')).not.toBeInTheDocument()
      const mutating = fetchMock.mock.calls
        .slice(callsBeforeCancel)
        .filter((c) => c[0] instanceof Request && (c[0] as Request).method !== 'GET')
      expect(mutating).toHaveLength(0)
    })

    it('reopening after failed save clears the error banner', async () => {
      const fetchMock = stubApi({ patchStatus: 500 })
      vi.stubGlobal('fetch', fetchMock)
      renderSection()
      await userEvent.click(
        await screen.findByRole('button', { name: /edit Simple Reckoning/i }),
      )
      const name = await screen.findByLabelText('Calendar name')
      await userEvent.clear(name)
      await userEvent.type(name, 'Renamed Reckoning')
      await userEvent.click(screen.getByRole('button', { name: /save calendar/i }))
      expect(await screen.findByText(/Invalid calendar configuration/i)).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByLabelText('Calendar name')).not.toBeInTheDocument()
      await userEvent.click(
        await screen.findByRole('button', { name: /edit Simple Reckoning/i }),
      )
      expect(screen.queryByText(/Invalid calendar configuration/i)).not.toBeInTheDocument()
    })

    it('reopening "New calendar" after a cancel starts from a blank draft', async () => {
      vi.stubGlobal('fetch', stubApi())
      renderSection()
      await userEvent.click(await screen.findByRole('button', { name: /new calendar/i }))
      await userEvent.type(await screen.findByLabelText('Calendar name'), 'Throwaway')
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      await userEvent.click(await screen.findByRole('button', { name: /new calendar/i }))
      expect(await screen.findByLabelText('Calendar name')).toHaveValue('New Calendar')
    })

    it('reopening an edit after cancelling a different edit re-seeds from that calendar', async () => {
      vi.stubGlobal('fetch', stubApi())
      renderSection()
      await userEvent.click(
        await screen.findByRole('button', { name: /edit Simple Reckoning/i }),
      )
      const name = await screen.findByLabelText('Calendar name')
      await userEvent.clear(name)
      await userEvent.type(name, 'Mangled')
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      await userEvent.click(
        await screen.findByRole('button', { name: /edit Tally of the Weave/i }),
      )
      expect(await screen.findByLabelText('Calendar name')).toHaveValue('Tally of the Weave')
    })
  })
})
