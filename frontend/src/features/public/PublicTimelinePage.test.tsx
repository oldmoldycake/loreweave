import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { render, screen } from '@testing-library/react'
import { jsonResponse } from '../../test/helpers'
import type { PublicWorldOut } from '../../api/generated/types.gen'
import { PublicWorldContext } from './publicWorld'
import PublicTimelinePage from './PublicTimelinePage'

const WORLD: PublicWorldOut = {
  name: 'Aria',
  slug: 'aria',
  description: '',
  mood: 'ember',
  entity_count: 2,
  types: [{ id: 't-event', key: 'event', name: 'Event', icon: 'calendar', color: '#3e5ba9' }],
  tags: [],
  calendar: {
    name: 'Simple Reckoning', description: '', anchor_day_offset: 0, epoch_weekday: 0,
    eras: [
      { id: 'be', position: 0, name: 'Before Epoch', abbreviation: 'BE', year_count: null, counts_backward: true },
      { id: 'ce', position: 1, name: 'Common Epoch', abbreviation: 'CE', year_count: null, counts_backward: false },
    ],
    months: Array.from({ length: 12 }, (_, i) => ({
      id: `m${i}`, position: i, name: `Month ${i + 1}`, day_count: 31, is_intercalary: false,
    })),
    weekdays: ['Firstday', 'Secondday', 'Thirdday', 'Fourthday', 'Fifthday', 'Sixthday', 'Seventhday'],
    leap_rules: [],
  },
  cover_version: null,
}

const TIMELINE = {
  truncated: false,
  entities: [
    {
      id: 'e1', name: 'The Sundering', slug: 'the-sundering', entity_type_id: 't-event',
      summary: 'The cataclysm before the epoch.',
      start_era_id: 'be', start_year: 1, start_month: null, start_day: null,
      end_era_id: null, end_year: null, end_month: null, end_day: null,
    },
  ],
  relationships: [],
}

function stubApi(timeline: unknown = TIMELINE) {
  return vi.fn().mockImplementation((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/timeline')) return Promise.resolve(jsonResponse(timeline))
    return Promise.resolve(jsonResponse([]))
  })
}

function renderPage(route = '/p/aria/timeline') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <PublicWorldContext.Provider value={WORLD}>
          <Routes>
            <Route path="/p/:worldSlug/timeline" element={<PublicTimelinePage />} />
          </Routes>
        </PublicWorldContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('PublicTimelinePage', () => {
  it('renders era groups from the mocked public timeline payload', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    expect(await screen.findByText('The Sundering')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Before Epoch' })).toBeInTheDocument()
  })

  it('entity links point at /p/{slug}/e/{entitySlug}', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    const link = await screen.findByRole('link', { name: 'The Sundering' })
    expect(link).toHaveAttribute('href', '/p/aria/e/the-sundering')
  })
})
