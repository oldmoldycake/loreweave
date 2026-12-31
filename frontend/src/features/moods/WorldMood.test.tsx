import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import WorldMood from './WorldMood'

const root = document.documentElement

/** Answers GET /api/worlds/{id} with that world's mood. */
function stubMoods(moods: Record<string, string>) {
  vi.stubGlobal('fetch', async (req: Request) => {
    const id = new URL(req.url).pathname.split('/').pop()!
    return jsonResponse({ id, mood: moods[id] })
  })
}

const links = (
  <>
    <WorldMood />
    <Link to="/">out</Link>
    <Link to="/worlds/w1/maps">maps</Link>
    <Link to="/worlds/w2">other world</Link>
  </>
)

afterEach(() => {
  vi.unstubAllGlobals()
  delete root.dataset.theme
})

describe('WorldMood', () => {
  it('dresses the page in the mood of the world, and undresses it outside', async () => {
    stubMoods({ w1: 'sea' })
    renderWithProviders(links, { route: '/worlds/w1/graph' })
    await waitFor(() => expect(root.dataset.mood).toBe('sea'))
    await userEvent.click(screen.getByText('out'))
    expect(root.dataset.mood).toBeUndefined()
  })

  it('keeps the mood between pages, and never the old one in the next world', async () => {
    stubMoods({ w1: 'sea', w2: 'star' })
    renderWithProviders(links, { route: '/worlds/w1' })
    await waitFor(() => expect(root.dataset.mood).toBe('sea'))

    const seen: (string | undefined)[] = []
    const observer = new MutationObserver(() => seen.push(root.dataset.mood))
    observer.observe(root, { attributeFilter: ['data-mood'] })
    await userEvent.click(screen.getByText('maps'))
    expect(seen).toEqual([])

    await userEvent.click(screen.getByText('other world'))
    // w2 isn't loaded yet: no mood rather than w1's.
    expect(root.dataset.mood).not.toBe('sea')
    await waitFor(() => expect(root.dataset.mood).toBe('star'))
    observer.disconnect()
  })

  it("leaves the person's light or dark choice alone", async () => {
    root.dataset.theme = 'light'
    stubMoods({ w1: 'ember' })
    renderWithProviders(links, { route: '/worlds/w1' })
    await waitFor(() => expect(root.dataset.mood).toBe('ember'))
    expect(root.dataset.theme).toBe('light')
    expect(root.style.colorScheme).toBe('')
  })
})
