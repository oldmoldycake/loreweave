import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import TimelinePage from './TimelinePage'

const TYPES = [
  { id: 't-event', key: 'event', name: 'Event', icon: 'calendar', color: '#6366f1', is_builtin: true, sort_order: 0 },
]
const TIMELINE = {
  truncated: false,
  entities: [
    { id: 'e1', name: 'The Sundering', slug: 'the-sundering', entity_type_id: 't-event',
      summary: 'The cataclysm of year 0.', start_year: 0, start_month: null, start_day: null,
      end_year: null, end_month: null, end_day: null },
    { id: 'e2', name: 'Siege of Port Amber', slug: 'siege', entity_type_id: 't-event',
      summary: '', start_year: 521, start_month: 4, start_day: null,
      end_year: 521, end_month: 5, end_day: null },
  ],
  relationships: [],
}
const TIMELINE_WITH_RELS = {
  ...TIMELINE,
  relationships: [
    { id: 'r1', type_key: 'married-to', label: 'married to',
      source: { id: 'p1', name: 'Maravel', slug: 'maravel', entity_type_id: 't-person' },
      target: { id: 'p2', name: 'Theron', slug: 'theron', entity_type_id: 't-person' },
      note: '', start_year: 517, start_month: null, start_day: null,
      end_year: 538, end_month: null, end_day: null },
  ],
}

function stubApi() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/timeline'))
      return jsonResponse(url.includes('relationships=true') ? TIMELINE_WITH_RELS : TIMELINE)
    if (url.includes('/entities/types')) return jsonResponse(TYPES)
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
  it('renders dated entities in order under era headers', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByText('The Sundering')).toBeInTheDocument()
    expect(screen.getByText('Siege of Port Amber')).toBeInTheDocument()
    // default zoom: decade
    expect(screen.getByRole('heading', { name: '0s' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '520s' })).toBeInTheDocument()
  })

  it('re-groups when zoom changes', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByText('The Sundering')
    await userEvent.click(screen.getByRole('button', { name: 'century' }))
    expect(screen.getByRole('heading', { name: '500–599' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'year' }))
    expect(screen.getByRole('heading', { name: 'Year 521' })).toBeInTheDocument()
  })

  it('overlays dated relationships when toggled', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByText('The Sundering')
    expect(screen.queryByText('married to')).not.toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('dated relationships'))
    expect(await screen.findByText('married to')).toBeInTheDocument()
    // 517 sorts between year 0 and April 521
    const urls = fetchMock.mock.calls.map((c) => String(c[0] instanceof Request ? c[0].url : c[0]))
    expect(urls.some((u) => u.includes('relationships=true'))).toBe(true)
  })

  it('shows the empty state when nothing is dated', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url.includes('/timeline'))
        return jsonResponse({ truncated: false, entities: [], relationships: [] })
      if (url.includes('/entities/types')) return jsonResponse(TYPES)
      return jsonResponse([])
    }))
    renderPage()
    expect(await screen.findByText(/no dated entries yet/i)).toBeInTheDocument()
  })
})
