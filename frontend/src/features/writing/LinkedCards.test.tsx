import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, screen, within } from '@testing-library/react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { EntityTypeOut } from '../../api/generated/types.gen'
import { entity, serve, TYPES } from '../../test/entityServer'
import { renderWithProviders } from '../../test/helpers'
import { useClothWorld } from '../cloth/useClothWorld'
import { EMPTY_DRAFT, type EntityDraft } from './draft'
import LinkedCards from './LinkedCards'
import { renewLinkedEntities } from './useLinkedEntities'

type Links = { name: string; top: number }[]

let server: ReturnType<typeof serve>
let client: QueryClient
const animate = vi.fn()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  server = serve()
  server.entities = {
    e1: entity(),
    e2: entity({ id: 'e2', name: 'Port Amber', slug: 'port-amber', entity_type_id: 't-place' }),
    e3: entity({ id: 'e3', name: 'Tomas', slug: 'tomas', summary: 'Keeps the light.' }),
    e4: entity({ id: 'e4', name: 'Ines', slug: 'ines', summary: 'A spy.', portrait_media_id: 'm4' }),
  }
  animate.mockReset().mockImplementation(() => ({ cancel: vi.fn() }))
  Element.prototype.animate = animate
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(Element.prototype, 'animate')
})

/** Lets the time pass, and answers arrive. */
const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

/** The page as far as the cards need it: the cloth loads the overview. */
function Page({ links, draft }: { links: Links; draft: EntityDraft }) {
  useClothWorld('w1')
  client = useQueryClient()
  const above = useRef<HTMLDivElement>(null)
  return (
    <>
      <div ref={above} data-testid="above" />
      <LinkedCards
        worldId="w1"
        entityId="e1"
        mood="ember"
        types={TYPES as EntityTypeOut[]}
        links={links}
        draft={draft}
        above={above}
      />
    </>
  )
}

const linksTo = (...names: string[]): Links => names.map((name, i) => ({ name, top: i * 200 }))

async function open(links: Links) {
  let shown = { links, draft: EMPTY_DRAFT }
  const { rerender, unmount } = renderWithProviders(<Page {...shown} />)
  await wait(20)
  const show = (next: Partial<typeof shown>) => {
    shown = { ...shown, ...next }
    rerender(<Page {...shown} />)
  }
  return {
    unmount,
    /** Someone scrolls, and the editor measures lines it hadn't seen. */
    measure: (links: Links) => show({ links }),
    /** Someone types. The editor tells about its links a moment later. */
    type: (links: Links) => {
      show({ draft: { ...EMPTY_DRAFT } })
      show({ links })
    },
  }
}

const group = () => screen.queryByRole('region', { name: 'Linked in this story' })
const cards = () => screen.queryAllByRole('link')
const names = () =>
  cards().map((card) => document.getElementById(card.getAttribute('aria-labelledby')!)!.textContent)

describe('LinkedCards', () => {
  it('shows picture, name and summary of entities the story links to', async () => {
    await open(linksTo('Ines', 'port amber'))
    const [ines, port] = within(group()!).getAllByRole('link')
    expect(ines).toHaveAccessibleName('Ines')
    expect(ines).toHaveAccessibleDescription('A spy.')
    expect(ines).toHaveAttribute('href', '/worlds/w1/entities/e4')
    expect(ines.querySelector('img')).toHaveAttribute('src', '/api/worlds/w1/media/m4/thumb')
    // Without a summary, what it is.
    expect(port).toHaveAccessibleName('Port Amber')
    expect(port).toHaveAccessibleDescription('Place')
    expect(port.querySelector('canvas')).toBeInTheDocument()
    // The overview that the cloth has loaded says it all.
    expect(server.asked.sort()).toEqual(['GET ', 'GET /entities/types', 'GET /graph/overview'])
  })

  it('looks up linked entities that are not among the hundred', async () => {
    server.beyond = ['e3', 'e4']
    server.entities.e2.body = 'Tomas went there.' // found as well, and not meant
    await open(linksTo('Ines', 'Port Amber', 'TOMAS'))
    expect(names()).toEqual(['Ines', 'Port Amber', 'Tomas'])
    expect(cards()[2]).toHaveAccessibleDescription('Keeps the light.')
    expect(cards()[0].querySelector('img')).toBeInTheDocument()
    expect(server.searched).toEqual(['Ines', 'TOMAS'])
    expect(server.asked).toContain('GET /entities/e3')
    expect(server.asked).toContain('GET /entities/e4')
  })

  it('asks for nothing without links', async () => {
    server.beyond = ['e3', 'e4']
    await open([])
    expect(server.asked.sort()).toEqual(['GET ', 'GET /entities/types', 'GET /graph/overview'])
    expect(group()).toBeNull()
  })

  it('shows nothing for names that do not exist yet', async () => {
    await open(linksTo('Nobody', 'Ines', 'Tom', 'X', 'long '.repeat(41)))
    expect(names()).toEqual(['Ines'])
    // The server has no search for one letter, nor names of over 200.
    expect(server.searched).toEqual(['Nobody', 'Tom'])
  })

  it('has no card of the entity that is being written', async () => {
    await open(linksTo('Mira'))
    expect(cards()).toEqual([])
    expect(group()).toBeNull()
  })

  describe('of several with the same name takes the one the server links to', () => {
    beforeEach(() => {
      server.entities.e5 = entity({ id: 'e5', name: 'The Tally', slug: 'the-tally-2', summary: 'Two.' })
      server.entities.e6 = entity({ id: 'e6', name: 'The Tally', slug: 'the-tally', summary: 'One.' })
      server.entities.e7 = entity({ id: 'e7', name: 'the tally', slug: 'the-tally-3', summary: 'Three.' })
    })

    it.each([
      ['in the overview', []],
      ['in the search', ['e5', 'e6', 'e7']],
      ['in both', ['e6', 'e7']],
    ])('%s', async (_, beyond) => {
      server.beyond = beyond
      const { measure } = await open(linksTo('the tally'))
      expect(cards()[0]).toHaveAccessibleDescription('Three.')
      measure(linksTo('THE TALLY'))
      await wait(20)
      expect(cards()[0]).toHaveAccessibleDescription('One.')
    })
  })

  it('remembers for a minute what it found, and what it did not', async () => {
    server.beyond = ['e4']
    const { type } = await open(linksTo('Ines', 'Nobody'))
    type([])
    await wait(300)
    expect(cards()).toEqual([])
    type(linksTo('Ines', 'Nobody'))
    await wait(300)
    expect(names()).toEqual(['Ines'])
    expect(server.searched).toEqual(['Ines', 'Nobody'])

    type([])
    await wait(60_000)
    type(linksTo('Ines', 'Nobody'))
    await wait(320)
    expect(server.searched).toEqual(['Ines', 'Nobody', 'Ines', 'Nobody'])
  })

  it.each(['GET /search', 'GET /entities/e4', 'GET /graph/overview'])(
    'does without a card, and without a word, if %s fails',
    async (route) => {
      server.beyond = ['e3', 'e4']
      server.refuse[route] = { status: 500, detail: 'boom' }
      const { type } = await open(linksTo('Ines', 'Port Amber'))
      const others = route === 'GET /graph/overview' ? ['Ines', 'Port Amber'] : ['Port Amber']
      expect(names()).toEqual(others)
      expect(screen.queryByRole('alert')).toBeNull()
      const asked = server.asked.length
      for (const _ of [1, 2, 3]) {
        type(linksTo('Ines', 'Port Amber'))
        await wait(1000)
      }
      expect(server.asked).toHaveLength(asked)
    },
  )

  it('asks only once, whatever the app does with other requests', async () => {
    const { type } = await open([])
    client.setDefaultOptions({ queries: { retry: 1 } })
    server.refuse['GET /search'] = { status: 500, detail: 'boom' }
    type(linksTo('Nobody'))
    await wait(300)
    await wait(10_000)
    expect(server.searched).toEqual(['Nobody'])
  })

  it('does not hold up the next page with answers that nobody waits for', async () => {
    server.beyond = ['e4']
    const answer = server.hold('GET /search')
    const { unmount } = await open(linksTo('Nobody 1', 'Nobody 2', 'Nobody 3'))
    unmount()
    await open(linksTo('Ines'))
    expect(server.searched).toEqual(['Nobody 1', 'Nobody 2', 'Nobody 3', 'Ines'])
    await answer()
    await wait(20)
    expect(names()).toEqual(['Ines'])
  })

  it('looks up forty names at most, and only a few at the same time', async () => {
    server.beyond = ['e4']
    const answer = server.hold('GET /search')
    const { unmount } = await open(linksTo(...Array.from({ length: 50 }, (_, i) => `Nobody ${i}`)))
    expect(server.searched).toEqual(['Nobody 0', 'Nobody 1', 'Nobody 2'])
    await answer()
    await wait(100)
    expect(server.searched).toHaveLength(40)
    unmount()
  })
})

/** The card with that name, as far as its place goes. */
const place = (name: string) => {
  const item = screen.getByRole('link', { name }).closest('li')!
  return item.style.translate.replace(/^0 /, '')
}
const moves = (property: string) =>
  animate.mock.calls.filter(([frames]) => property in frames).map(([frames]) => frames[property])

describe('LinkedCards, beside the story', () => {
  let above: number
  let less: boolean
  let width: number
  let inesHeight: number
  /** Tells whoever watches this element that it has another size. */
  let resized: (element: HTMLElement) => void
  beforeEach(() => {
    ;[above, less, width, inesHeight] = [214, false, 1180, 150]
    const watched = new Map<Element, () => void>()
    resized = (element) => act(() => watched.get(element)?.())
    vi.stubGlobal('matchMedia', (media: string) =>
      Object.assign(new EventTarget(), {
        media,
        matches: /reduced-motion: reduce/.test(media)
          ? less
          : width >= Number(/^\(width >= (\d+)px\)$/.exec(media)?.[1] ?? Infinity),
      }),
    )
    vi.stubGlobal(
      'ResizeObserver',
      class {
        tell: () => void
        constructor(tell: () => void) {
          this.tell = tell
        }
        observe(element: Element) {
          watched.set(element, this.tell)
        }
        disconnect() {
          for (const [element, tell] of watched) if (tell === this.tell) watched.delete(element)
        }
      },
    )
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.testid === 'above') return above
      return this.textContent!.includes('Ines') ? inesHeight : 108
    })
  })

  it('has each beside its link, or below the one before it', async () => {
    await open([
      { name: 'Ines', top: 0 },
      { name: 'Port Amber', top: 34 },
      { name: 'Nobody', top: 40 },
      { name: 'Tomas', top: 900 },
    ])
    expect(place('Ines')).toBe('200px') // 14 px above
    expect(place('Port Amber')).toBe('364px') // 14 px below Ines
    expect(place('Tomas')).toBe('1100px')
    // As long as it takes to scroll to the last one.
    expect(group()!.style.height).toBe('1208px')
  })

  it('holds still while someone types, and then moves everything together', async () => {
    const { type } = await open([{ name: 'Tomas', top: 0 }])
    expect(moves('opacity')).toHaveLength(1)
    animate.mockClear()

    type([{ name: 'Tomas', top: 34 }])
    await wait(299)
    type([
      { name: 'Ines', top: 0 },
      { name: 'Tomas', top: 68 },
    ])
    above = 260 // the summary has got another line
    resized(screen.getByTestId('above'))
    await wait(299)
    expect(names()).toEqual(['Tomas'])
    expect(place('Tomas')).toBe('200px')
    expect(animate).not.toHaveBeenCalled()

    await wait(1)
    expect(names()).toEqual(['Ines', 'Tomas'])
    expect(place('Ines')).toBe('246px')
    expect(place('Tomas')).toBe('410px')
    expect(moves('translate')).toEqual([['0 200px', '0 410px']])
    expect(moves('opacity')).toEqual([[0, 1]]) // only Ines
    expect(animate.mock.calls.map(([, { duration }]) => duration)).toEqual([350, 350])
  })

  it('asks nothing, and shows no answer, while someone types', async () => {
    server.beyond = ['e3', 'e4']
    const { type } = await open([])
    type(linksTo('Ines'))
    await wait(299)
    expect(server.searched).toEqual([])
    const answer = server.hold('GET /search')
    await wait(1)
    expect(server.searched).toEqual(['Ines'])

    type(linksTo('Ines', 'Tomas'))
    await answer()
    await wait(299)
    expect(cards()).toEqual([])
    expect(server.searched).toEqual(['Ines'])
    await wait(1)
    expect(names()).toEqual(['Ines'])
    await wait(20)
    expect(names()).toEqual(['Ines', 'Tomas'])
  })

  it('shows what a save has renewed when nobody types', async () => {
    server.beyond = ['e4']
    const { type } = await open(linksTo('Ines'))
    server.entities.e4.summary = 'Not a spy.'
    await wait(60_000)
    expect(server.searched).toEqual(['Ines']) // time alone changes nothing
    const answer = server.hold('GET /search')
    renewLinkedEntities(client, 'w1')
    renewLinkedEntities(client, 'w1')
    type(linksTo('Ines'))
    await answer()
    await wait(299)
    expect(server.searched).toEqual(['Ines', 'Ines'])
    expect(cards()[0]).toHaveAccessibleDescription('A spy.')
    await wait(1)
    expect(cards()[0]).toHaveAccessibleDescription('Not a spy.')
  })

  it('takes places at once that the editor only measured', async () => {
    const { measure, type } = await open([{ name: 'Tomas', top: 300 }])
    const cancel = vi.fn()
    animate.mockReset().mockImplementation(() => ({ cancel }))
    measure([{ name: 'Tomas', top: 330 }])
    expect(place('Tomas')).toBe('530px')
    expect(animate).not.toHaveBeenCalled()

    // Also while it's still on its way.
    type([{ name: 'Tomas', top: 364 }])
    await wait(300)
    expect(moves('translate')).toEqual([['0 530px', '0 564px']])
    expect(cancel).not.toHaveBeenCalled()
    measure([{ name: 'Tomas', top: 400 }])
    expect(place('Tomas')).toBe('600px')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(animate).toHaveBeenCalledTimes(1)
  })

  it('moves only what someone can see', async () => {
    const { type } = await open([
      { name: 'Tomas', top: 200 },
      { name: 'Ines', top: 800 },
    ])
    expect(moves('opacity')).toHaveLength(1)
    type([
      { name: 'Tomas', top: 234 },
      { name: 'Ines', top: 834 },
    ])
    await wait(300)
    expect(moves('translate')).toEqual([['0 400px', '0 434px']])
    expect(place('Ines')).toBe('1034px')
  })

  it('keeps a card in sight that has the focus, when its place was only a guess', async () => {
    const { measure, type } = await open([{ name: 'Tomas', top: 5000 }])
    const scroll = vi.fn()
    HTMLElement.prototype.scrollIntoView = scroll
    onTestFinished(() => void Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView'))
    let scrolled = 4700
    vi.spyOn(group()!, 'getBoundingClientRect').mockImplementation(
      () => ({ top: -scrolled }) as DOMRect,
    )
    measure([{ name: 'Tomas', top: 5100 }])
    expect(scroll).not.toHaveBeenCalled()
    act(() => cards()[0].focus())
    measure([{ name: 'Tomas', top: 5200 }])
    expect(scroll).toHaveBeenCalledTimes(1)

    // But whoever types or scrolls away isn't brought back to it.
    type([{ name: 'Tomas', top: 5300 }])
    await wait(300)
    scrolled = 0
    measure([{ name: 'Tomas', top: 5400 }])
    expect(place('Tomas')).toBe('5600px')
    expect(scroll).toHaveBeenCalledTimes(1)
  })

  it('makes room for a card that comes late', async () => {
    server.beyond = ['e4']
    const answer = server.hold('GET /search')
    await open([
      { name: 'Ines', top: 0 },
      { name: 'Tomas', top: 34 },
    ])
    expect(place('Tomas')).toBe('234px')
    await answer()
    await wait(20)
    expect(place('Tomas')).toBe('364px')
    expect(moves('translate')).toEqual([['0 234px', '0 364px']])
  })

  it('follows when something above the story changes by itself', async () => {
    await open([{ name: 'Tomas', top: 0 }])
    animate.mockClear()
    above = 274 // the font of the title has come
    resized(screen.getByTestId('above'))
    expect(place('Tomas')).toBe('260px')
    expect(animate).not.toHaveBeenCalled()
  })

  it('goes there when a window gets wide enough', async () => {
    width = 1179
    await open([{ name: 'Tomas', top: 0 }])
    expect(place('Tomas')).toBe('')
    width = 1180
    resized(screen.getByTestId('above')) // the margins grow with the window
    expect(place('Tomas')).toBe('200px')
  })

  it('makes room for a card that gets taller by itself', async () => {
    await open([
      { name: 'Ines', top: 0 },
      { name: 'Tomas', top: 34 },
    ])
    animate.mockClear()
    inesHeight = 172 // its font has come, and is wider
    resized(screen.getByRole('link', { name: 'Ines' }).closest('li')!)
    expect(place('Tomas')).toBe('386px')
    expect(animate).not.toHaveBeenCalled()
  })

  it('moves nothing for people who ask for less motion', async () => {
    less = true
    const { type } = await open([{ name: 'Tomas', top: 0 }])
    type([
      { name: 'Ines', top: 0 },
      { name: 'Tomas', top: 34 },
    ])
    await wait(299)
    expect(names()).toEqual(['Tomas'])
    await wait(1)
    expect(place('Tomas')).toBe('364px')
    expect(animate).not.toHaveBeenCalled()
  })

  it('moves nothing below the story, where cards have no place of their own', async () => {
    width = 1179
    const { type } = await open([{ name: 'Tomas', top: 0 }])
    type([
      { name: 'Ines', top: 0 },
      { name: 'Tomas', top: 34 },
    ])
    await wait(300)
    expect(names()).toEqual(['Ines', 'Tomas'])
    expect(moves('translate')).toEqual([])
  })
})
