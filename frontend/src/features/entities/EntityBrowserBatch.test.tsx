import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityBrowserPage from './EntityBrowserPage'

const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9',
    is_builtin: true, sort_order: 0 },
]
const ENTITY = (id: string, name: string) => ({
  id, entity_type_id: 't-person', name, slug: id, summary: '', body: '',
  dev_notes: '', tags: [], custom_fields: {},
  created_at: '2026-07-10T12:00:00Z', updated_at: '2026-07-10T12:00:00Z',
})

/** Respects offset/limit so a "Load more" page actually gets the next slice
 * instead of the same two items again (the old stub always returned the same
 * fixed [Frodo, Sam] pair regardless of query params — harmless under the old
 * growing-`limit`-replaces-the-whole-list model, but wrong now that pages
 * accumulate: it would render duplicate-keyed cards). */
function stubApi({ total = 2 } = {}) {
  const all =
    total <= 2
      ? [ENTITY('e1', 'Frodo'), ENTITY('e2', 'Sam')].slice(0, total)
      : Array.from({ length: total }, (_, i) => ENTITY(`e${i}`, `Entity ${i}`))
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('/api/worlds/w1'))
      return jsonResponse({
        id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
        role: 'owner', created_at: '2026-07-12T12:00:00Z',
        updated_at: '2026-07-12T12:00:00Z',
      })
    if (url.includes('/entities/types')) return jsonResponse(TYPES)
    if (url.includes('/tags')) return jsonResponse({ items: [], total: 0, limit: 50, offset: 0 })
    if (url.includes('/relationships/types')) return jsonResponse([])
    if (url.includes('/fields')) return jsonResponse([])
    const parsed = new URL(url)
    const offset = Number(parsed.searchParams.get('offset') ?? '0')
    const limit = Number(parsed.searchParams.get('limit') ?? '50')
    return jsonResponse({ items: all.slice(offset, offset + limit), total, limit, offset })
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
  it('shows the count line and loads more with a fixed page size (no growing-limit ceiling)', async () => {
    const fetchMock = stubApi({ total: 120 })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    // First page is a full 50 — the old mock ignored limit/offset and always
    // handed back exactly 2 items, which is what made "Showing 2 of 120" true
    // before; a pagination-aware stub now surfaces the real first-page size.
    expect(await screen.findByText(/showing 50 of 120/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /load more/i }))
    await waitFor(() => expect(screen.getByText(/showing 100 of 120/i)).toBeInTheDocument())
    const urls = fetchMock.mock.calls.map((c) =>
      String(c[0] instanceof Request ? c[0].url : c[0]),
    )
    // page size stays 50 forever — offset advances instead of limit growing
    expect(urls.some((u) => u.includes('offset=50') && u.includes('limit=50'))).toBe(true)
    expect(urls.every((u) => !u.includes('limit=100'))).toBe(true)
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
