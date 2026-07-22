import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import TagPicker from './TagPicker'

afterEach(() => vi.unstubAllGlobals())

describe('TagPicker', () => {
  it('adds a tag via Enter and PUTs the full set', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse([
        { id: '1', name: 'hobbit' },
        { id: '2', name: 'ring-bearer' },
      ]),
    )
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <TagPicker worldId="w1" entityId="e1" currentTags={[{ id: '1', name: 'hobbit' }]} />,
    )

    await userEvent.type(screen.getByPlaceholderText(/add tag/i), 'Ring Bearer{Enter}')

    const put = fetchMock.mock.calls
      .map((c) => c[0])
      .find((r) => r instanceof Request && r.method === 'PUT') as Request
    expect(put).toBeDefined()
    expect(await put.json()).toEqual({ names: ['hobbit', 'ring bearer'] })
  })

  it('removes a tag via its chip button', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([]))
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(
      <TagPicker worldId="w1" entityId="e1" currentTags={[{ id: '1', name: 'hobbit' }]} />,
    )
    // The Chip's onRemove button gets an explicit removeLabel (children is
    // `#{name}`, a non-string node, so Chip's derived "Remove #hobbit"
    // fallback would miss this query) — assert the exact accessible name.
    const removeButton = screen.getByRole('button', { name: 'remove hobbit' })
    expect(removeButton).toHaveAccessibleName('remove hobbit')
    await userEvent.click(removeButton)
    const put = fetchMock.mock.calls
      .map((c) => c[0])
      .find((r) => r instanceof Request && r.method === 'PUT') as Request
    expect(await put.json()).toEqual({ names: [] })
  })

  it('disables editing while a tag update is in flight', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(() => {})))
    renderWithProviders(
      <TagPicker worldId="w1" entityId="e1" currentTags={[{ id: '1', name: 'hobbit' }]} />,
    )
    await userEvent.type(screen.getByPlaceholderText(/add tag/i), 'ring{Enter}')
    expect(screen.getByPlaceholderText(/add tag/i)).toBeDisabled()
    expect(screen.getByRole('button', { name: /remove hobbit/i })).toBeDisabled()
  })

  it('shows an error when the tag update fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(jsonResponse({ detail: 'nope' }, 422))),
    )
    renderWithProviders(
      <TagPicker worldId="w1" entityId="e1" currentTags={[]} />,
    )
    await userEvent.type(screen.getByPlaceholderText(/add tag/i), 'bad{Enter}')
    expect(await screen.findByText('nope')).toBeInTheDocument()
  })
})
