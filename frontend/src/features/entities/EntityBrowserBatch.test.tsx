import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityBrowserPage from './EntityBrowserPage'

const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#6366f1',
    is_builtin: true, sort_order: 0 },
]
const ENTITY = (id: string, name: string) => ({
  id, entity_type_id: 't-person', name, slug: id, summary: '', body: '',
  dev_notes: '', tags: [], custom_fields: {},
  created_at: '2026-07-10T12:00:00Z', updated_at: '2026-07-10T12:00:00Z',
})

function stubApi({ total = 2 } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('/api/worlds/w1'))
      return jsonResponse({
        id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
        role: 'owner', created_at: '2026-07-12T12:00:00Z',
        updated_at: '2026-07-12T12:00:00Z',
      })
    if (url.includes('/entities/types')) return jsonResponse(TYPES)
    if (url.includes('/tags')) return jsonResponse([])
    if (url.includes('/relationships/types')) return jsonResponse([])
    if (url.includes('/fields')) return jsonResponse([])
    return jsonResponse({
      items: [ENTITY('e1', 'Frodo'), ENTITY('e2', 'Sam')],
      total,
      limit: 50,
      offset: 0,
    })
  })
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId/entities" element={<EntityBrowserPage />} />
    </Routes>,
    { route: '/worlds/w1/entities' },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('EntityBrowserPage batch & pagination', () => {
  it('shows the count line and loads more with a larger limit', async () => {
    const fetchMock = stubApi({ total: 120 })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    expect(await screen.findByText(/showing 2 of 120/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /load more/i }))
    const urls = fetchMock.mock.calls.map((c) =>
      String(c[0] instanceof Request ? c[0].url : c[0]),
    )
    expect(urls.some((u) => u.includes('limit=100'))).toBe(true)
  })

  it('selecting entities opens the batch bar; clearing hides it', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderPage()
    await screen.findByText('Frodo')
    await userEvent.click(screen.getByRole('checkbox', { name: /select Frodo/i }))
    await userEvent.click(screen.getByRole('checkbox', { name: /select Sam/i }))
    expect(screen.getByText(/2 selected/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /clear selection/i }))
    expect(screen.queryByText(/2 selected/i)).toBeNull()
  })
})
