import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityDetailPage from './EntityDetailPage'

const FRODO = {
  id: 'e-frodo', entity_type_id: 't-person', name: 'Frodo', slug: 'frodo',
  summary: '', body: '', dev_notes: '', tags: [{ id: 'tag1', name: 'hero' }],
  custom_fields: {}, hidden_from_public: false,
  created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
}

function stubApi(role: 'owner' | 'viewer') {
  const world = {
    id: 'w1', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
    role, created_at: '2026-07-12T12:00:00Z', updated_at: '2026-07-12T12:00:00Z',
  }
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (url.endsWith('/api/worlds/w1')) return jsonResponse(world)
    if (url.includes('/media')) return jsonResponse([])
    if (url.includes('/fields')) return jsonResponse([])
    if (url.includes('/entities/types')) return jsonResponse([])
    if (url.includes('/relationships/types')) return jsonResponse([])
    if (url.includes('/relationships'))
      return jsonResponse({ items: [], total: 0, limit: 200, offset: 0 })
    if (url.includes('/links')) return jsonResponse({ resolved: [], unresolved: [] })
    if (url.includes('/backlinks')) return jsonResponse([])
    // Must precede the generic `/e-frodo` substring match below.
    if (url.includes('/map-features')) return jsonResponse([])
    if (req?.method === 'PATCH' && url.includes('/e-frodo')) {
      const body = await req.clone().json()
      return jsonResponse({ ...FRODO, ...body })
    }
    if (url.includes('/e-frodo')) return jsonResponse(FRODO)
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

describe('EntityDetailPage role gating', () => {
  it('shows editor affordances to an owner', async () => {
    vi.stubGlobal('fetch', stubApi('owner'))
    renderPage()
    await screen.findByRole('heading', { name: 'Frodo' })
    expect(await screen.findByRole('link', { name: /edit/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /delete/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /duplicate/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'History' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hidden from public' })).toBeInTheDocument()
  })

  it('hides editor affordances from a viewer but keeps reading intact', async () => {
    vi.stubGlobal('fetch', stubApi('viewer'))
    renderPage()
    await screen.findByRole('heading', { name: 'Frodo' })
    expect(screen.queryByRole('link', { name: /edit/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /duplicate/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'History' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hidden from public' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /view graph/i })).toBeInTheDocument()
    expect(screen.getByText('#hero')).toBeInTheDocument() // read-only tag chip
  })

  it('toggles hidden_from_public via PATCH from the editor-only chip', async () => {
    const fetchMock = stubApi('owner')
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
    await screen.findByRole('heading', { name: 'Frodo' })
    const chip = screen.getByRole('button', { name: 'Hidden from public' })
    expect(chip).toHaveAttribute('aria-pressed', 'false')

    await userEvent.click(chip)

    const patch = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'PATCH')
    expect(patch).toBeDefined()
    expect(await patch!.clone().json()).toEqual({ hidden_from_public: true })
    await waitFor(() => expect(chip).toHaveAttribute('aria-pressed', 'true'))
  })
})
