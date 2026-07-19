import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityFormPage from './EntityFormPage'

const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9',
    is_builtin: true, sort_order: 0 },
]

function stubApi() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/fields')) return jsonResponse([])
    if (url.includes('/entities/types')) return jsonResponse(TYPES)
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('EntityFormPage', () => {
  it('surfaces an error when the entity types fail to load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'boom' }, 500)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities/new" element={<EntityFormPage mode="create" />} />
      </Routes>,
      { route: '/worlds/w1/entities/new' },
    )
    expect(await screen.findByText(/could not load entity types/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled()
  })

  it('has noValidate on the form so the browser never shows native bubbles', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities/new" element={<EntityFormPage mode="create" />} />
      </Routes>,
      { route: '/worlds/w1/entities/new' },
    )
    const name = await screen.findByLabelText('Name')
    expect(name.closest('form')).toHaveAttribute('novalidate')
  })

  it('renders an inline error and focuses the name field on an empty submit, firing no request', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities/new" element={<EntityFormPage mode="create" />} />
      </Routes>,
      { route: '/worlds/w1/entities/new' },
    )
    await screen.findByLabelText('Name')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))

    expect(await screen.findByText('Name is required.')).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByLabelText('Name'))
    expect(screen.getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true')
    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'POST',
      ),
    ).toBe(false)
  })
})
