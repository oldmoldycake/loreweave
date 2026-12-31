import { useState } from 'react'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useQuery } from '@tanstack/react-query'
import { getEntityOptions } from '../../api/generated/@tanstack/react-query.gen'
import { entity } from '../../test/entityServer'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import TagPicker from './TagPicker'

afterEach(() => vi.unstubAllGlobals())

const tags = (...names: string[]) => names.map((name) => ({ id: name, name }))

/** A server that applies tag changes as they come in, and answers them only
 * when told to, unless it's `prompt`. */
function serve(start: string[], { prompt = false, refuse = [] as string[] } = {}) {
  const server = {
    tags: start,
    sent: [] as { method: string; body: unknown }[],
    answers: [] as (() => Promise<void>)[],
  }
  vi.stubGlobal('fetch', async (request: Request) => {
    if (request.method === 'GET') return jsonResponse(entity({ tags: tags(...server.tags) }))
    const body = (await request.json()) as { add?: string[]; remove?: string[] }
    server.sent.push({ method: request.method, body })
    const refused = body.add?.find((name) => refuse.includes(name))
    if (!refused)
      server.tags = [...new Set([...server.tags, ...(body.add ?? [])])]
        .filter((name) => !body.remove?.includes(name))
        .sort()
    const response = refused
      ? jsonResponse({ detail: `no ${refused}` }, 422)
      : jsonResponse(tags(...server.tags))
    if (!prompt) {
      await new Promise<void>((resolve) =>
        server.answers.push(() => act(async () => resolve())),
      )
    }
    return response
  })
  return server
}

/** With the tags from the entity's query, as on its page. */
function Page() {
  const { data } = useQuery(getEntityOptions({ path: { world_id: 'w1', entity_id: 'e1' } }))
  return data ? <TagPicker worldId="w1" entityId="e1" currentTags={data.tags} /> : null
}

const field = () => screen.getByPlaceholderText(/add tag/i)
const chips = () =>
  screen.queryAllByRole('button', { name: /^remove / }).map((b) => b.ariaLabel!.slice(7))
const chip = (name: string) => screen.getByRole('button', { name: `remove ${name}` })

describe('TagPicker', () => {
  it('sends only the added tag, so one that it has not seen stays', async () => {
    const server = serve(['hobbit', 'siege'], { prompt: true })
    renderWithProviders(<TagPicker worldId="w1" entityId="e1" currentTags={tags('hobbit')} />)

    await userEvent.type(field(), 'Ring Bearer{Enter}')

    await waitFor(() => expect(server.sent).toHaveLength(1))
    expect(server.sent).toEqual([{ method: 'PATCH', body: { add: ['ring-bearer'] } }])
    expect(server.tags).toContain('siege')
  })

  it('sends only the removed tag', async () => {
    const server = serve(['hobbit'], { prompt: true })
    renderWithProviders(<TagPicker worldId="w1" entityId="e1" currentTags={tags('hobbit')} />)

    await userEvent.click(chip('hobbit'))

    await waitFor(() => expect(server.sent).toHaveLength(1))
    expect(server.sent[0]).toEqual({ method: 'PATCH', body: { remove: ['hobbit'] } })
  })

  it('takes one tag after the other while saving, and keeps the focus', async () => {
    const server = serve([])
    renderWithProviders(<Page />)

    await userEvent.type(await screen.findByPlaceholderText(/add tag/i), 'alpha{Enter}')
    expect(field()).toHaveFocus()
    expect(field()).toBeEnabled()
    await userEvent.keyboard('beta{Enter}')

    await waitFor(() => expect(server.answers).toHaveLength(1))
    expect(server.sent.map((s) => s.body)).toEqual([{ add: ['alpha'] }])
    await server.answers[0]()
    await waitFor(() => expect(server.answers).toHaveLength(2))
    expect(server.sent[1].body).toEqual({ add: ['beta'] })
    await server.answers[1]()
    await waitFor(() => expect(chips()).toEqual(['alpha', 'beta']))
    expect(field()).toHaveFocus()
    expect(field()).toHaveValue('')
  })

  it('disables only the chip that is being removed, and does not drop the focus', async () => {
    const server = serve(['hobbit', 'siege'])
    renderWithProviders(<Page />)
    await screen.findByRole('button', { name: 'remove hobbit' })

    await userEvent.click(chip('hobbit'))

    expect(chip('hobbit')).toBeDisabled()
    expect(chip('siege')).toBeEnabled()
    expect(field()).toHaveFocus()
    await waitFor(() => expect(server.answers).toHaveLength(1))
    await server.answers[0]()
    await waitFor(() => expect(chips()).toEqual(['siege']))
    expect(field()).toHaveFocus()
  })

  it('says which tag was refused, also after a later one was taken', async () => {
    const server = serve([], { refuse: ['bad'] })
    renderWithProviders(<Page />)

    await userEvent.type(await screen.findByPlaceholderText(/add tag/i), 'bad{Enter}good{Enter}')
    await waitFor(() => expect(server.answers).toHaveLength(1))
    await server.answers[0]()
    // The refusal doesn't hold up what was typed after it.
    await waitFor(() => expect(server.answers).toHaveLength(2))
    expect(server.sent[1].body).toEqual({ add: ['good'] })
    await server.answers[1]()

    await waitFor(() => expect(chips()).toEqual(['good']))
    expect(screen.getByText('Could not add #bad: no bad')).toBeInTheDocument()

    // Until it's tried again.
    await userEvent.type(field(), 'bad{Enter}')
    expect(screen.queryByText(/could not add/i)).toBeNull()
  })

  it('adds a tag again that is still being removed, after the removal', async () => {
    const server = serve(['hobbit', 'siege'])
    renderWithProviders(<Page />)
    await screen.findByRole('button', { name: 'remove hobbit' })

    await userEvent.click(chip('hobbit'))
    await userEvent.keyboard('hobbit{Enter}')
    await userEvent.click(chip('siege'))

    await waitFor(() => expect(server.answers).toHaveLength(1))
    expect(server.sent.map((s) => s.body)).toEqual([{ remove: ['hobbit'] }])
    expect(field()).toBeEnabled()
    // Also the one that waits for its turn.
    expect(chip('hobbit')).toBeDisabled()
    expect(chip('siege')).toBeDisabled()

    await server.answers[0]()
    await waitFor(() => expect(server.answers).toHaveLength(2))
    expect(server.sent[1].body).toEqual({ add: ['hobbit'] })
    await server.answers[1]()
    await waitFor(() => expect(server.answers).toHaveLength(3))
    await server.answers[2]()

    await waitFor(() => expect(chips()).toEqual(['hobbit']))
    expect(server.tags).toEqual(['hobbit'])
  })

  it('drops a refusal once the same tag is taken', async () => {
    const refuse = ['late']
    const server = serve([], { refuse })
    renderWithProviders(<Page />)

    await userEvent.type(await screen.findByPlaceholderText(/add tag/i), 'late{Enter}late{Enter}')
    await waitFor(() => expect(server.answers).toHaveLength(1))
    refuse.length = 0
    await server.answers[0]()
    await waitFor(() => expect(server.answers).toHaveLength(2))
    await server.answers[1]()

    await waitFor(() => expect(chips()).toEqual(['late']))
    expect(screen.queryByText(/could not add/i)).toBeNull()
  })

  it('still sends what waits for its turn after the picker is gone', async () => {
    const server = serve([])
    function Leaving() {
      const [there, setThere] = useState(true)
      return (
        <>
          <button onClick={() => setThere(false)}>leave</button>
          {there && <Page />}
        </>
      )
    }
    renderWithProviders(<Leaving />)

    await userEvent.type(await screen.findByPlaceholderText(/add tag/i), 'one{Enter}two{Enter}')
    await userEvent.click(screen.getByRole('button', { name: 'leave' }))
    await waitFor(() => expect(server.answers).toHaveLength(1))
    await server.answers[0]()

    await waitFor(() => expect(server.sent).toHaveLength(2))
    expect(server.sent[1].body).toEqual({ add: ['two'] })
  })

  it('sends a tag as the server will store it, and nothing for a name without one', async () => {
    const server = serve([], { prompt: true })
    renderWithProviders(<Page />)

    await userEvent.type(await screen.findByPlaceholderText(/add tag/i), '#{Enter}')
    expect(field()).toHaveValue('#')
    await userEvent.clear(field())
    await userEvent.type(field(), ' #Two  Words {Enter}')

    await waitFor(() => expect(server.sent).toHaveLength(1))
    expect(server.sent[0].body).toEqual({ add: ['two-words'] })
  })

  it('drops an old refusal once a later tag is taken', async () => {
    serve([], { refuse: ['bad'], prompt: true })
    renderWithProviders(<Page />)

    await userEvent.type(await screen.findByPlaceholderText(/add tag/i), 'bad{Enter}')
    await screen.findByText('Could not add #bad: no bad')
    await userEvent.type(field(), 'good')
    // Not by typing alone.
    expect(screen.getByText('Could not add #bad: no bad')).toBeInTheDocument()
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(chips()).toEqual(['good']))
    expect(screen.queryByText(/could not add/i)).toBeNull()
  })

  it('keeps a refusal that comes back while the next tag is being typed', async () => {
    const server = serve([], { refuse: ['bad'] })
    renderWithProviders(<Page />)

    await userEvent.type(await screen.findByPlaceholderText(/add tag/i), 'bad{Enter}go')
    await waitFor(() => expect(server.answers).toHaveLength(1))
    await server.answers[0]()
    await screen.findByText('Could not add #bad: no bad')
    await userEvent.keyboard('od{Enter}')
    await waitFor(() => expect(server.answers).toHaveLength(2))
    await server.answers[1]()

    await waitFor(() => expect(chips()).toEqual(['good']))
    expect(screen.getByText('Could not add #bad: no bad')).toBeInTheDocument()
  })

  it('gives the chip back after a refused removal, without fetching', async () => {
    let fetched = 0
    vi.stubGlobal('fetch', async (request: Request) => {
      if (request.method === 'GET') fetched++
      return request.method === 'GET'
        ? jsonResponse(entity({ tags: tags('hobbit') }))
        : jsonResponse({ detail: 'nope' }, 403)
    })
    renderWithProviders(<Page />)
    await screen.findByRole('button', { name: 'remove hobbit' })

    await userEvent.click(chip('hobbit'))

    await screen.findByText('Could not remove #hobbit: nope')
    await waitFor(() => expect(chip('hobbit')).toBeEnabled())
    expect(fetched).toBe(1)
  })

  it('says which tag could not be removed', async () => {
    vi.stubGlobal('fetch', async () => jsonResponse({ detail: 'nope' }, 403))
    renderWithProviders(<TagPicker worldId="w1" entityId="e1" currentTags={tags('hobbit')} />)

    await userEvent.click(chip('hobbit'))

    expect(await screen.findByText('Could not remove #hobbit: nope')).toBeInTheDocument()
    expect(chip('hobbit')).toBeEnabled()
  })
})
