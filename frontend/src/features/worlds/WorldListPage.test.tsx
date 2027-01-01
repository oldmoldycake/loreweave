import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import WorldListPage from './WorldListPage'

const WORLD = (
  name: string,
  slug: string,
  extra: {
    id?: string
    entity_count?: number
    last_entity_edit?: string | null
    cover_status?: string | null
    cover_version?: string | null
  } = {},
) => ({
  id: crypto.randomUUID(),
  name,
  slug,
  description: '',
  owner_id: crypto.randomUUID(),
  role: 'owner',
  published: false,
  entity_count: 0,
  hidden_entity_count: 0,
  last_entity_edit: null,
  cover_status: null,
  cover_version: null,
  created_at: '2026-07-10T12:00:00Z',
  updated_at: '2026-07-10T12:00:00Z',
  ...extra,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('WorldListPage', () => {
  it('renders the worlds returned by the API', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse([WORLD('Middle Earth', 'middle-earth'), WORLD('Aria', 'aria')]),
      ),
    )
    renderWithProviders(<WorldListPage />)

    expect(await screen.findByText('Middle Earth')).toBeInTheDocument()
    expect(screen.getByText('Aria')).toBeInTheDocument()
  })

  it('shows an empty state when there are no worlds', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse([])))
    renderWithProviders(<WorldListPage />)

    expect(await screen.findByText(/no worlds yet/i)).toBeInTheDocument()
  })

  it('shows a card skeleton while worlds load', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    renderWithProviders(<WorldListPage />)
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
  })

  it('shows entity count and last-edited time per world card', async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse([
          WORLD('Middle Earth', 'middle-earth', {
            entity_count: 3,
            last_entity_edit: twoHoursAgo,
          }),
          WORLD('Aria', 'aria', { entity_count: 0, last_entity_edit: null }),
        ]),
      ),
    )
    renderWithProviders(<WorldListPage />)

    const middleEarthCard = (await screen.findByText('Middle Earth')).closest('li')!
    expect(within(middleEarthCard).getByText(/3 entities/i)).toBeInTheDocument()
    expect(within(middleEarthCard).getByText(/2 hours ago/i)).toBeInTheDocument()

    const ariaCard = screen.getByText('Aria').closest('li')!
    expect(within(ariaCard).getByText(/0 entities/i)).toBeInTheDocument()
    expect(within(ariaCard).queryByText(/ago/i)).not.toBeInTheDocument()
  })

  it('shows a cover strip only for worlds whose cover is ready', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse([
          WORLD('Middle Earth', 'middle-earth', { id: 'w-me', cover_status: 'ready', cover_version: 'v1' }),
          WORLD('Aria', 'aria', { id: 'w-aria', cover_status: 'pending' }),
          WORLD('Nowhere', 'nowhere', { id: 'w-no', cover_status: null }),
        ]),
      ),
    )
    renderWithProviders(<WorldListPage />)

    // The strip is decorative (alt="", the world name sits right beside it), so
    // it carries no img role — query the DOM directly.
    const readyCard = (await screen.findByText('Middle Earth')).closest('li')!
    expect(readyCard.querySelector('img')).toHaveAttribute('src', '/api/worlds/w-me/cover/thumb?v=v1')
    // Pending and no-cover worlds render no strip — no gray placeholder.
    expect(screen.getByText('Aria').closest('li')!.querySelector('img')).toBeNull()
    expect(screen.getByText('Nowhere').closest('li')!.querySelector('img')).toBeNull()
  })

  it('keeps the create-world form collapsed behind a dialog until opened', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse([WORLD('Middle Earth', 'middle-earth')])),
    )
    renderWithProviders(<WorldListPage />)

    await screen.findByText('Middle Earth')
    expect(screen.queryByLabelText(/^name$/i)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /new world/i }))
    expect(await screen.findByLabelText(/^name$/i)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: /create world/i })).toBeInTheDocument()
  })

  it('keeps world creation one click away when there are zero worlds', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse([])))
    renderWithProviders(<WorldListPage />)

    await screen.findByText(/no worlds yet/i)
    expect(screen.queryByLabelText(/^name$/i)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /new world/i }))
    expect(await screen.findByLabelText(/^name$/i)).toBeInTheDocument()
  })

  it('cancel closes the dialog and clears anything typed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse([])))
    renderWithProviders(<WorldListPage />)

    await userEvent.click(await screen.findByRole('button', { name: /new world/i }))
    await userEvent.type(await screen.findByLabelText(/^name$/i), 'Aria')
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(screen.queryByLabelText(/^name$/i)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /new world/i }))
    expect(await screen.findByLabelText(/^name$/i)).toHaveValue('')
  })

  it('has noValidate on the create-world form so the browser never shows native bubbles', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse([])))
    renderWithProviders(<WorldListPage />)
    await userEvent.click(await screen.findByRole('button', { name: /new world/i }))
    const name = await screen.findByLabelText(/^name$/i)
    expect(name.closest('form')).toHaveAttribute('novalidate')
  })

  it('renders an inline error and focuses the name field on an empty submit, firing no request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([]))
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(<WorldListPage />)

    await userEvent.click(await screen.findByRole('button', { name: /new world/i }))
    await screen.findByLabelText(/^name$/i)
    await userEvent.click(screen.getByRole('button', { name: /create world/i }))

    expect(await screen.findByText('Name is required.')).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByLabelText(/^name$/i))
    expect(screen.getByLabelText(/^name$/i)).toHaveAttribute('aria-invalid', 'true')
    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'POST',
      ),
    ).toBe(false)
  })

  it('clears the inline error once the name field is edited', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse([])))
    renderWithProviders(<WorldListPage />)
    await userEvent.click(await screen.findByRole('button', { name: /new world/i }))
    await userEvent.click(screen.getByRole('button', { name: /create world/i }))
    expect(await screen.findByText('Name is required.')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/^name$/i), 'A')
    expect(screen.queryByText('Name is required.')).not.toBeInTheDocument()
  })

  it('creates a world once the name is filled in', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : null
      const method = (req ? req.method : init?.method) ?? 'GET'
      if (method === 'POST')
        return jsonResponse({
          id: 'w-new', name: 'Aria', slug: 'aria', description: '', owner_id: 'u1',
          role: 'owner', published: false, entity_count: 0, hidden_entity_count: 0,
          last_entity_edit: null,
          created_at: '2026-07-10T12:00:00Z', updated_at: '2026-07-10T12:00:00Z',
        }, 201)
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(<WorldListPage />)

    await userEvent.click(await screen.findByRole('button', { name: /new world/i }))
    await userEvent.type(await screen.findByLabelText(/^name$/i), 'Aria')
    await userEvent.click(screen.getByRole('button', { name: /create world/i }))

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          (c) => c[0] instanceof Request && c[0].method === 'POST',
        ),
      ).toBe(true),
    )
  })

  it('clears mutation error on cancel and reopen', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : null
      const method = (req ? req.method : init?.method) ?? 'GET'
      if (method === 'POST')
        return jsonResponse({ detail: 'World with this name already exists' }, 409)
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(<WorldListPage />)

    await userEvent.click(await screen.findByRole('button', { name: /new world/i }))
    await userEvent.type(await screen.findByLabelText(/^name$/i), 'Aria')
    await userEvent.click(screen.getByRole('button', { name: /create world/i }))

    expect(await screen.findByText('World with this name already exists')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(screen.queryByLabelText(/^name$/i)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /new world/i }))
    expect(await screen.findByLabelText(/^name$/i)).toHaveValue('')
    expect(screen.queryByText('World with this name already exists')).not.toBeInTheDocument()
  })
})
