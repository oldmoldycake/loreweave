import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import TimelinePage from './TimelinePage'

const TYPES = [
  { id: 't-event', key: 'event', name: 'Event', icon: 'calendar', color: '#3e5ba9', is_builtin: true, sort_order: 0 },
]
const CAL = {
  id: 'c1', name: 'Simple Reckoning', description: '', anchor_day_offset: 0,
  epoch_weekday: 0, is_active: true,
  eras: [
    { id: 'be', position: 0, name: 'Before Epoch', abbreviation: 'BE',
      year_count: null, counts_backward: true },
    { id: 'ce', position: 1, name: 'Common Epoch', abbreviation: 'CE',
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
const TIMELINE = {
  truncated: false,
  entities: [
    { id: 'e1', name: 'The Sundering', slug: 'the-sundering', entity_type_id: 't-event',
      summary: 'The cataclysm before the epoch.',
      start_era_id: 'be', start_year: 1, start_month: null, start_day: null,
      end_era_id: null, end_year: null, end_month: null, end_day: null },
    { id: 'e2', name: 'Siege of Port Amber', slug: 'siege', entity_type_id: 't-event',
      summary: '',
      start_era_id: 'ce', start_year: 521, start_month: 4, start_day: 12,
      end_era_id: 'ce', end_year: 521, end_month: 5, end_day: null },
  ],
  relationships: [],
}
const TIMELINE_WITH_RELS = {
  ...TIMELINE,
  relationships: [
    { id: 'r1', type_key: 'married-to', label: 'married to',
      source: { id: 'p1', name: 'Maravel', slug: 'maravel', entity_type_id: 't-person' },
      target: { id: 'p2', name: 'Theron', slug: 'theron', entity_type_id: 't-person' },
      note: '',
      start_era_id: 'ce', start_year: 517, start_month: null, start_day: null,
      end_era_id: 'ce', end_year: 538, end_month: null, end_day: null },
  ],
}

function stubApi() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/timeline'))
      return jsonResponse(url.includes('relationships=true') ? TIMELINE_WITH_RELS : TIMELINE)
    if (url.includes('/entities/types')) return jsonResponse(TYPES)
    if (url.includes('/calendars')) return jsonResponse([CAL])
    return jsonResponse([])
  })
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/timeline" element={<TimelinePage />} />
    </Routes>,
    { route: '/worlds/w1/timeline' },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('TimelinePage', () => {
  it('defaults to era zoom with calendar-named headers', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByText('The Sundering')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Before Epoch' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Common Epoch' })).toBeInTheDocument()
  })

  it('re-groups across era/century/decade/year zooms', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByText('The Sundering')
    await userEvent.click(screen.getByRole('button', { name: 'Century' }))
    expect(screen.getByRole('heading', { name: 'CE 500s' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Decade' }))
    expect(screen.getByRole('heading', { name: 'CE 520s' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Year' }))
    expect(screen.getByRole('heading', { name: 'CE 521' })).toBeInTheDocument()
  })

  it('renders weekday-annotated calendar dates with tooltips', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    // CE 521-04-12 in Simple Reckoning: world-day computation puts it on a
    // deterministic weekday; assert the shape, not the arithmetic (the
    // engine suite owns the arithmetic).
    const date = await screen.findByText(/12 Month 4, CE 521/)
    expect(date).toHaveAttribute('title', expect.stringContaining('Month 4, CE 521'))
    expect(date.textContent).toMatch(/day, 12 Month 4, CE 521/) // weekday prefix
  })

  it('overlays dated relationships when toggled', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText('The Sundering')
    expect(screen.queryByText('married to')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: /dated relationships/i }))
    expect(await screen.findByText('married to')).toBeInTheDocument()
    const urls = fetchMock.mock.calls.map((c) => String(c[0] instanceof Request ? c[0].url : c[0]))
    expect(urls.some((u) => u.includes('relationships=true'))).toBe(true)
  })

  it('marks a compressed year-gap between distant groups', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByText('The Sundering')
    // The Sundering (BE 1) and the Siege of Port Amber (CE 521) sit ~521
    // years apart; the spine surfaces that distance rather than abutting the
    // two era bands as if adjacent. 372-day year → floor(193812 / 372) = 521.
    expect(screen.getByText(/521 years/)).toBeInTheDocument()
  })

  it('shows the empty state when nothing is dated', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url.includes('/timeline'))
        return jsonResponse({ truncated: false, entities: [], relationships: [] })
      if (url.includes('/entities/types')) return jsonResponse(TYPES)
      if (url.includes('/calendars')) return jsonResponse([CAL])
      return jsonResponse([])
    }))
    renderPage()
    expect(await screen.findByText(/no dated entries yet/i)).toBeInTheDocument()
  })
})
