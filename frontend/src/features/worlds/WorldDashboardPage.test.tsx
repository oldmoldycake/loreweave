import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest'
import { onlineManager } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router'
import { stubCanvas } from '../../test/canvas'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import Cloth from '../cloth/Cloth'
import WorldDashboardPage from './WorldDashboardPage'

// The real one, with its props written down.
vi.mock('../cloth/Cloth', async (original) => {
  const real = await original<typeof import('../cloth/Cloth')>()
  return { default: vi.fn(real.default) }
})
const cloth = () => vi.mocked(Cloth).mock.lastCall![0]

const WORLD = (extra: Record<string, unknown> = {}) => ({
  id: 'w1',
  name: 'Aria',
  slug: 'aria',
  description: 'A pitch for this world',
  mood: 'ember',
  owner_id: 'u1',
  role: 'owner',
  published: false,
  entity_count: 0,
  hidden_entity_count: 0,
  last_entity_edit: null,
  cover_status: null,
  created_at: '2026-07-10T12:00:00Z',
  updated_at: '2026-07-10T12:00:00Z',
  ...extra,
})

const ENTITY = (extra: Record<string, unknown> = {}) => ({
  id: 'e1',
  entity_type_id: 't1',
  name: 'Aldous',
  portrait_media_id: null,
  updated_at: '2026-07-10T12:00:00Z',
  ...extra,
})

const TYPE = (extra: Record<string, unknown> = {}) => ({
  id: 't1',
  key: 'person',
  name: 'Person',
  icon: 'user',
  color: '#3e5ba9',
  is_builtin: true,
  sort_order: 0,
  entity_count: 0,
  ...extra,
})

/** What the page asks for besides the world itself. */
type Part = '/graph/overview' | '/entities/types' | '/entities'

// Each part answers by itself: `broken` ones with an error, `waiting` ones not
// at all. The world is whatever no part matches.
function stubApi({
  world = WORLD() as Record<string, unknown>,
  worldStatus = 200,
  entities = [] as Record<string, unknown>[],
  types = [TYPE()] as Record<string, unknown>[],
  broken = [] as Part[],
  waiting = [] as Part[],
} = {}) {
  const server = { broken, waiting }
  const parts: [Part, unknown][] = [
    ['/graph/overview', { nodes: [], edges: [], mentions: [], truncated: false }],
    ['/entities/types', types],
    ['/entities', { items: entities, total: entities.length, limit: 5, offset: 0 }],
  ]
  vi.stubGlobal('fetch', async (request: Request) => {
    const { pathname } = new URL(request.url)
    const [part, body] = parts.find(([part]) => pathname.endsWith(part)) ?? []
    if (!part) return jsonResponse(world, worldStatus)
    if (server.waiting.includes(part)) return new Promise(() => {})
    if (server.broken.includes(part)) return jsonResponse({ detail: 'broken' }, 500)
    return jsonResponse(body)
  })
  return server
}

const threeHoursAgo = () => new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()

const Address = () => <p data-testid="address">{useLocation().pathname}</p>

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/worlds/:worldId" element={<WorldDashboardPage />} />
      <Route path="*" element={<Address />} />
    </Routes>,
    { route: '/worlds/w1' },
  )
}

const title = () => screen.findByRole('heading', { name: 'Aria', level: 1 })
/** Text takes its color from the nearest element around it that sets one. */
const colorOf = (element: Element) =>
  element.closest('.text-ink, .text-hero')!.classList.contains('text-hero') ? 'hero' : 'ink'
const hrefs = (links: HTMLElement[]) => links.map((l) => l.getAttribute('href'))

beforeEach(() => void vi.mocked(Cloth).mockClear())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('WorldDashboardPage', () => {
  it('renders the world name and description', async () => {
    stubApi()
    renderPage()
    expect(await title()).toBeInTheDocument()
    expect(screen.getByText('A pitch for this world')).toBeInTheDocument()
  })

  it('cuts a long description under the name, and has all of it below', async () => {
    const description = 'The tide took the bells first. '.repeat(20).trim()
    stubApi({ world: WORLD({ description }) })
    renderPage()
    const heading = await screen.findByRole('heading', { name: 'About this world' })
    expect(within(heading.parentElement!).getByText(description)).toBeInTheDocument()
    const start = screen.getByText(/^The tide took the bells first\..*\w…$/).textContent!
    expect(start.length).toBeLessThan(220)
    expect(description.startsWith(start.slice(0, -1))).toBe(true)
  })

  it('shows entity count and last-edited time', async () => {
    stubApi({
      world: WORLD({ entity_count: 12 }),
      entities: [ENTITY({ updated_at: threeHoursAgo() }), ENTITY({ id: 'e2', name: 'Bramble' })],
    })
    renderPage()
    expect(await screen.findByText('12 entities')).toBeInTheDocument()
    const line = await screen.findByText(/3 hours ago/)
    expect(line.parentElement).toHaveTextContent('Aldous, edited 3 hours ago')
  })

  it('cuts a long name so that it and the time fit in one line', async () => {
    // As if a line had room for so many letters: what's after them wraps.
    let room = 37
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      const before = this.previousElementSibling?.textContent ?? ''
      return before && (before + this.textContent).length > room ? 22 : 0
    })
    stubApi({
      world: WORLD({ entity_count: 1 }),
      entities: [ENTITY({ name: 'The Night the Bells Fell', updated_at: threeHoursAgo() })],
    })
    renderPage()
    const line = (await screen.findByText(/, edited/)).parentElement!
    expect(line).toHaveTextContent('The Night the Be…, edited 3 hours ago')

    // The space before a cut goes as well.
    room = 35
    fireEvent(window, new Event('resize'))
    expect(line).toHaveTextContent('The Night the…, edited 3 hours ago')

    room = 100
    fireEvent(window, new Event('resize'))
    expect(line).toHaveTextContent('The Night the Bells Fell, edited 3 hours ago')
  })

  it('shows the entity count without an edited time when there are no entities yet', async () => {
    stubApi()
    renderPage()
    expect(await screen.findByText('0 entities')).toBeInTheDocument()
    expect(screen.queryByText(/edited/i)).not.toBeInTheDocument()
  })

  it('shows a skeleton while loading', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    renderPage()
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
  })

  it('shows a page error and a link back when the world cannot be loaded', async () => {
    stubApi({ world: { detail: 'World not found' }, worldStatus: 404 })
    renderPage()
    expect(await screen.findByText(/world not found/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /back to your worlds/i })).toBeInTheDocument()
  })

  it('continues with the entity edited last', async () => {
    stubApi({
      world: WORLD({ role: 'editor', entity_count: 2 }),
      entities: [ENTITY(), ENTITY({ id: 'e2', name: 'Bramble' })],
    })
    renderPage()
    expect(await screen.findByRole('link', { name: 'Continue writing' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/e1/edit',
    )
    expect(screen.getByRole('link', { name: 'New entity' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/new',
    )
  })

  it('offers a first entity in an empty world', async () => {
    stubApi()
    renderPage()
    expect(await screen.findByRole('link', { name: 'Write your first entity' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/new',
    )
    expect(screen.queryByText('Continue writing')).toBeNull()
    expect(screen.queryByText('New entity')).toBeNull()
  })

  it('lets viewers read, not write', async () => {
    stubApi({ world: WORLD({ role: 'viewer', entity_count: 1 }), entities: [ENTITY()] })
    renderPage()
    expect(await screen.findByRole('link', { name: 'Read the latest' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/e1',
    )
    for (const link of hrefs(screen.getAllByRole('link'))) expect(link).not.toMatch(/\/(new|edit)$/)
  })

  it('offers viewers of an empty world nothing to do', async () => {
    stubApi({ world: WORLD({ role: 'viewer' }) })
    renderPage()
    await screen.findByText('0 entities')
    expect(screen.queryAllByRole('link')).toEqual([])
  })

  it('keeps the place of the main button while the latest entity loads', async () => {
    stubApi({ world: WORLD({ entity_count: 3 }), waiting: ['/entities'] })
    renderPage()
    expect(await screen.findByRole('link', { name: 'New entity' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Continue writing' })).toBeNull()
    expect(screen.getByText('Continue writing').closest('[aria-hidden]')).not.toBeNull()
  })

  it('works without the overview, the types and the latest entities', async () => {
    stubApi({
      world: WORLD({ entity_count: 3 }),
      broken: ['/graph/overview', '/entities/types', '/entities'],
    })
    renderPage()
    expect(await title()).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Continue writing')).toBeNull())
    expect(hrefs(screen.getAllByRole('link'))).toEqual(['/worlds/w1/entities/new'])
    expect(screen.getByText('3 entities')).toBeInTheDocument()
    expect(screen.queryByText('Recently edited')).toBeNull()
    // Also without them there's a cloth, only without threads.
    await waitFor(() => expect(cloth().world).toEqual({ threads: [], links: [], count: 3 }))
  })

  it('lists what the world holds by type, most first', async () => {
    stubApi({
      world: WORLD({ entity_count: 15 }),
      types: [
        TYPE({ entity_count: 3 }),
        TYPE({ id: 't2', key: 'event', name: 'Event' }),
        TYPE({ id: 't3', key: 'place', name: 'Place', entity_count: 12 }),
      ],
    })
    renderPage()
    await screen.findByRole('link', { name: 'Place 12' })
    const list = screen.getByRole('heading', { name: 'In this world' }).closest('section')!
    const links = within(list).getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['Place 12', 'Person 3'])
    expect(hrefs(links)).toEqual([
      '/worlds/w1/entities?type=place',
      '/worlds/w1/entities?type=person',
    ])
  })

  it('lists recently-edited entities with portraits and types', async () => {
    stubApi({
      world: WORLD({ entity_count: 2 }),
      entities: [
        ENTITY({ id: 'e1', name: 'Aldous', portrait_media_id: 'm1' }),
        ENTITY({ id: 'e2', name: 'Bramble', portrait_media_id: null }),
      ],
    })
    const { container } = renderPage()
    expect(await screen.findByRole('heading', { name: 'Recently edited' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Aldous Person' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/e1',
    )
    expect(screen.getByRole('link', { name: 'Bramble Person' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/e2',
    )
    // A portrait where there is one, and a woven emblem where there's none.
    expect(container.querySelectorAll('li img')).toHaveLength(1)
    expect(container.querySelector('li img')).toHaveAttribute('src', '/api/worlds/w1/media/m1/thumb')
    expect(container.querySelectorAll('li canvas')).toHaveLength(1)
  })

  describe('on its cloth', () => {
    it('keeps the title in the page color until the cloth is painted', async () => {
      stubApi({ world: WORLD({ entity_count: 28 }) }) // and no canvas to paint on
      renderPage()
      const heading = await title()
      await waitFor(() => expect(Cloth).toHaveBeenCalled())
      expect(colorOf(heading)).toBe('ink')
    })

    it('lights up the title once it stands on the hill', async () => {
      stubCanvas({ width: 1200, height: 800 })
      stubApi({ world: WORLD({ entity_count: 28 }) })
      renderPage()
      const heading = await title()
      await waitFor(() => expect(colorOf(heading)).toBe('hero'))
    })

    it('leaves it in the page color under the short cloth of a young world', async () => {
      const canvas = stubCanvas({ width: 1200, height: 800 })
      stubApi({ world: WORLD({ entity_count: 5 }) })
      renderPage()
      const heading = await title()
      await waitFor(() => expect(canvas.draws()).toBeGreaterThan(0))
      expect(colorOf(heading)).toBe('ink')
    })

    it('takes the light off the title when the cloth is gone', async () => {
      stubCanvas({ width: 1200, height: 800 })
      const server = stubApi({
        world: WORLD({ entity_count: 28 }),
        broken: ['/graph/overview'],
      })
      renderPage()
      const heading = await title()
      await waitFor(() => expect(colorOf(heading)).toBe('hero'))
      // Back online, the overview is asked for again, and there's none meanwhile.
      server.waiting = ['/graph/overview']
      act(() => {
        onlineManager.setOnline(false)
        onlineManager.setOnline(true)
      })
      await waitFor(() => expect(colorOf(heading)).toBe('ink'))
    })

    it('weaves the cover in once it is ready', async () => {
      stubApi({ world: WORLD({ cover_status: 'ready' }) })
      const { unmount } = renderPage()
      await waitFor(() => expect(cloth()?.cover).toBe('/api/worlds/w1/cover/thumb'))
      unmount()

      vi.mocked(Cloth).mockClear()
      stubApi({ world: WORLD({ cover_status: 'pending' }) })
      renderPage()
      await waitFor(() => expect(Cloth).toHaveBeenCalled())
      expect(cloth().cover).toBeUndefined()
    })

    it("opens a thread's entity", async () => {
      stubApi({ world: WORLD({ entity_count: 1 }) })
      renderPage()
      await waitFor(() => expect(Cloth).toHaveBeenCalled())
      act(() => cloth().onOpen!('e7'))
      expect(await screen.findByTestId('address')).toHaveTextContent('/worlds/w1/entities/e7')
    })
  })
})
