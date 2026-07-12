import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityFormPage from './EntityFormPage'

const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#6366f1',
    is_builtin: true, sort_order: 0 },
]
const FIELDS = [
  { id: 'f-age', entity_type_id: 't-person', key: 'age', label: 'Age',
    field_type: 'number', config: {}, required: false, sort_order: 0,
    created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z' },
]

function stubApi() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/fields')) return jsonResponse(FIELDS)
    if (url.includes('/entities/types')) return jsonResponse(TYPES)
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('EntityFormPage custom number fields', () => {
  it('blocks submit with a visible error when a number field parses non-finite', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities/new" element={<EntityFormPage mode="create" />} />
      </Routes>,
      { route: '/worlds/w1/entities/new' },
    )
    const age = await screen.findByLabelText('Age')
    await userEvent.type(screen.getByLabelText('Name'), 'Frodo')
    // In real browsers a number input keeps the syntactically valid '1e400',
    // which Number() parses to Infinity — and JSON.stringify(Infinity) is
    // null, the clear-sentinel. jsdom is stricter and sanitizes any value
    // that parses to ±Infinity down to '', so emulate the browser by
    // replacing jsdom's sanitizing value accessor before firing the change.
    let raw = '1e400'
    Object.defineProperty(age, 'value', {
      configurable: true,
      get: () => raw,
      set: (v: unknown) => {
        raw = String(v)
      },
    })
    fireEvent.change(age)
    await userEvent.click(screen.getByRole('button', { name: /save/i }))

    expect(await screen.findByText(/finite number/i)).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some((c) => c[0] instanceof Request && c[0].method === 'POST'),
    ).toBe(false)
  })
})
