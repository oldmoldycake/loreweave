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
    await userEvent.click(screen.getByRole('button', { name: /remove hobbit/i }))
    const put = fetchMock.mock.calls
      .map((c) => c[0])
      .find((r) => r instanceof Request && r.method === 'PUT') as Request
    expect(await put.json()).toEqual({ names: [] })
  })
})
