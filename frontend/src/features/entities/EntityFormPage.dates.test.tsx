import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityFormPage from './EntityFormPage'

const TYPES = [
  { id: 't-event', key: 'event', name: 'Event', icon: 'calendar', color: '#3e5ba9', is_builtin: true, sort_order: 0 },
]
const EXISTING = {
  id: 'e1', entity_type_id: 't-event', name: 'The Sundering', slug: 'the-sundering',
  summary: '', body: '', dev_notes: '', custom_fields: {}, tags: [],
  start_year: 0, start_month: null, start_day: null,
  end_year: null, end_month: null, end_day: null,
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}
const CALENDAR = {
  id: 'cal-1', name: 'Reckoning', description: '', anchor_day_offset: 0, epoch_weekday: 0,
  is_active: true,
  eras: [
    { id: 'era-1', position: 0, name: 'First Age', abbreviation: 'FA', year_count: null, counts_backward: false },
  ],
  months: [
    { id: 'm-1', position: 0, name: 'Firstmonth', day_count: 30, is_intercalary: false },
    { id: 'm-2', position: 1, name: 'Secondmonth', day_count: 30, is_intercalary: false },
  ],
  weekdays: ['Oneday', 'Twoday'],
  leap_rules: [],
}

function stubApi(calendars: unknown[] = []) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    const method = (input instanceof Request ? input.method : init?.method) ?? 'GET'
    if (url.includes('/entities/types') && !url.includes('/fields')) return jsonResponse(TYPES)
    if (url.includes('/fields')) return jsonResponse([])
    if (url.includes('/calendars')) return jsonResponse(calendars)
    if (url.endsWith('/entities/e1') && method === 'GET') return jsonResponse(EXISTING)
    if (url.endsWith('/entities/e1') && method === 'PATCH')
      return jsonResponse({ ...EXISTING, start_year: 10 })
    if (url.endsWith('/entities') && method === 'POST')
      return jsonResponse({ ...EXISTING, id: 'e-new' }, 201)
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

async function submittedBody(fetchMock: ReturnType<typeof stubApi>, method: string) {
  const call = fetchMock.mock.calls.find((c) => {
    const m = (c[0] instanceof Request ? c[0].method : c[1]?.method) ?? 'GET'
    return m === method
  })
  expect(call).toBeDefined()
  const req = call![0]
  if (req instanceof Request) return JSON.parse(await req.clone().text())
  return JSON.parse(String(call![1]?.body))
}

describe('EntityFormPage dates', () => {
  it('create sends set date parts and omits blanks', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities/new" element={<EntityFormPage mode="create" />} />
      </Routes>,
      { route: '/worlds/w1/entities/new' },
    )
    await screen.findByLabelText('Name')
    await userEvent.type(screen.getByLabelText('Name'), 'Siege of Port Amber')
    await userEvent.type(screen.getByLabelText('start year'), '521')
    await userEvent.type(screen.getByLabelText('start month'), '4')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const body = await submittedBody(fetchMock, 'POST')
    expect(body.start_year).toBe(521)
    expect(body.start_month).toBe(4)
    expect(body.start_day).toBeUndefined()
  })

  it('edit pre-fills dates and clearing a field PATCHes explicit null', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities/:entityId/edit" element={<EntityFormPage mode="edit" />} />
      </Routes>,
      { route: '/worlds/w1/entities/e1/edit' },
    )
    const startYear = await screen.findByLabelText('start year')
    expect(startYear).toHaveValue('0')
    await userEvent.clear(startYear)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const body = await submittedBody(fetchMock, 'PATCH')
    expect(body.start_year).toBeNull()
  })

  it('rejects non-numeric date input before submitting', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities/new" element={<EntityFormPage mode="create" />} />
      </Routes>,
      { route: '/worlds/w1/entities/new' },
    )
    await screen.findByLabelText('Name')
    await userEvent.type(screen.getByLabelText('Name'), 'X')
    await userEvent.type(screen.getByLabelText('start year'), 'abc')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/must be numbers/i)).toBeInTheDocument()
    const posts = fetchMock.mock.calls.filter((c) => {
      const m = (c[0] instanceof Request ? c[0].method : c[1]?.method) ?? 'GET'
      return m === 'POST'
    })
    expect(posts).toHaveLength(0)
  })

  it('labels each date control visibly once the calendar loads, without breaking existing aria-label queries', async () => {
    const fetchMock = stubApi([CALENDAR])
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities/new" element={<EntityFormPage mode="create" />} />
      </Routes>,
      { route: '/worlds/w1/entities/new' },
    )
    await screen.findByLabelText('Name')
    // Calendar-branch controls (era/month selects) only render once the
    // calendar query resolves — this also proves the fallback -> calendar
    // swap keeps the same aria-labels that pre-existing tests rely on.
    const startEra = await screen.findByLabelText('start era')
    const startYear = screen.getByLabelText('start year')
    const startMonth = screen.getByLabelText('start month')
    const startDay = screen.getByLabelText('start day')
    const endEra = screen.getByLabelText('end era')

    expect(document.querySelector(`label[for="${startEra.id}"]`)).toHaveTextContent('Era')
    expect(document.querySelector(`label[for="${startYear.id}"]`)).toHaveTextContent('Year')
    expect(document.querySelector(`label[for="${startMonth.id}"]`)).toHaveTextContent('Month')
    expect(document.querySelector(`label[for="${startDay.id}"]`)).toHaveTextContent('Day')
    expect(document.querySelector(`label[for="${endEra.id}"]`)).toHaveTextContent('Era')

    // Scoped per side, the new visible label resolves through the real
    // getByLabelText query users would write.
    const startGroup = screen.getByTestId('date-start')
    expect(within(startGroup).getByLabelText(/era/i)).toBe(startEra)
    expect(within(startGroup).getByLabelText(/^year/i)).toBe(startYear)
  })
})
