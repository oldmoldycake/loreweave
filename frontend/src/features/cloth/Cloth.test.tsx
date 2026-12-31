import { StrictMode, useRef, useState, type ComponentProps } from 'react'
import { flushSync } from 'react-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { stubCanvas } from '../../test/canvas'
import type { Mood } from '../moods/moods'
import Cloth from './Cloth'
import { stitch } from './stitch'
import { weave, type ClothWorld } from './weave'

// The real ones, with their calls written down: what was painted, and up to where.
vi.mock('./weave', async (original) => {
  const real = await original<typeof import('./weave')>()
  return { ...real, weave: vi.fn(real.weave) }
})
vi.mock('./stitch', async (original) => {
  const real = await original<typeof import('./stitch')>()
  return { ...real, stitch: vi.fn(real.stitch) }
})
const woven = () => vi.mocked(weave).mock.lastCall![0]
const pictures = () => vi.mocked(weave).mock.calls.length
const edge = () => [...vi.mocked(stitch).mock.lastCall![2].edge!]

const world = (count: number): ClothWorld => ({
  threads: Array.from({ length: count }, (_, i) => ({
    id: `e${i}`,
    name: `Entity ${i}`,
    color: '#10b981',
  })),
  links: [],
  count,
})

/** A title on the page, `top` to `bottom` and up to `right`. */
function titleAt(top: number, bottom: number, right = 300) {
  const element = document.createElement('div')
  const place = { top, bottom, left: 0, right }
  element.getBoundingClientRect = () => place as DOMRect
  return { title: { current: element }, place }
}

function hang(props: Partial<ComponentProps<typeof Cloth>> = {}) {
  let now = { mood: 'ember' as const, world: world(28), ...props }
  const view = render(<Cloth {...now} />)
  const shuttle = view.container.querySelector<SVGElement>('[data-shuttle]')!
  return {
    ...view,
    shuttle,
    change: (next: Partial<ComponentProps<typeof Cloth>>) => {
      now = { ...now, ...next }
      view.rerender(<Cloth {...now} />)
    },
  }
}

/** React renders after each frame, as in a browser. */
const frames = (count: number) => {
  for (let i = 0; i < count; i++) act(() => vi.advanceTimersToNextFrame())
}
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
// Three crossings of 520 ms, the frames in which they turn around, and the new
// picture, which takes a few frames of its own.
const CROSSED = 1800
const PAINTED = 50

function lessMotion() {
  vi.stubGlobal('matchMedia', (media: string) =>
    Object.assign(new EventTarget(), {
      media,
      matches: media.includes('reduced-motion'),
    }),
  )
}

/** jsdom doesn't load fonts; this says so when a test does. */
function stubFonts() {
  const fonts = new EventTarget()
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true })
  onTestFinished(() => void Reflect.deleteProperty(document, 'fonts'))
  return { loaded: () => fonts.dispatchEvent(new Event('loadingdone')) }
}

/** Cover art that loads or fails when the test says so. */
function stubImages() {
  const images: { src: string; onload?: (() => void) | null; onerror?: (() => void) | null }[] = []
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      naturalWidth = 512
      naturalHeight = 256
      onload = null
      onerror = null
      constructor() {
        images.push(this)
      }
    },
  )
  return images
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(weave).mockClear()
  vi.mocked(stitch).mockClear()
  onTestFinished(() => void vi.useRealTimers())
})

describe('Cloth', () => {
  it('does nothing, and says nothing, without a canvas', () => {
    const onPainted = vi.fn()
    const { change } = hang({ onPainted, ...titleAt(300, 500) })
    change({ mood: 'sea', saves: 1 })
    expect(onPainted).not.toHaveBeenCalled()
    expect(weave).not.toHaveBeenCalled()
  })

  it('says whether the title stands on the hill', () => {
    stubCanvas({ width: 800, height: 600 })
    for (const [count, onHill] of [
      [28, true],
      [20, true],
      [19, false],
      [3, false],
    ] as const) {
      const onPainted = vi.fn()
      hang({ world: world(count), onPainted, ...titleAt(300, 500) })
      expect(onPainted.mock.calls).toEqual([[{ onHill }]])
    }
  })

  it('keeps to itself: hidden from screen readers, and no taller than its place', () => {
    stubCanvas({ width: 800, height: 600 })
    const { container } = hang()
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
    expect(container.firstElementChild).toHaveClass('absolute', 'inset-0')
  })

  describe('with a title', () => {
    it('ends above the title of a young world', () => {
      stubCanvas({ width: 800, height: 600 })
      hang({ world: world(9), ...titleAt(240, 500) })
      const { bottom, hillTop, hillRight, ch } = woven()
      expect(Math.max(...edge()) * ch).toBeLessThanOrEqual(240 - 26)
      expect(Math.max(...edge()) * ch).toBeGreaterThan(240 - 26 - ch)
      expect(bottom).toBe(Math.max(...edge()) * ch)
      expect([hillTop, hillRight]).toEqual([undefined, undefined])
    })

    it('ends where the world does if that is higher up', () => {
      stubCanvas({ width: 800, height: 600 })
      hang({ world: world(1), ...titleAt(500, 590) })
      expect(Math.max(...edge()) * woven().ch).toBeLessThan(600 * 0.22)
    })

    it('has a hill from above the title to below it once the world has grown', () => {
      stubCanvas({ width: 800, height: 600 })
      hang({ world: world(20), ...titleAt(300, 540, 420) })
      expect(woven()).toMatchObject({ hillTop: 300, hillRight: 420 })
      expect(Math.min(...edge()) * woven().ch).toBeGreaterThanOrEqual(540 + 24)
    })

    it('paints nothing below its own end when the title reaches that far', () => {
      stubCanvas({ width: 800, height: 600 })
      hang({ world: world(20), ...titleAt(300, 640) })
      expect(woven().bottom).toBeLessThanOrEqual(600 + woven().ch)
    })

    it('measures the title from its own corner, and to the end of the words', () => {
      stubCanvas({ width: 800, height: 600 })
      const { title } = titleAt(100, 340, 700)
      title.current.innerHTML = '<h1>The Vale</h1><p>A coast</p><button>Go</button>'
      title.current.querySelector('button')!.getClientRects = () =>
        [{ right: 260, width: 90 }] as unknown as DOMRectList
      const ends: Record<string, number> = { 'The Vale': 410, 'A coast': 350, Go: 240 }
      vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (
        this: Range,
      ) {
        return [
          { right: ends[this.toString()], width: 200 },
        ] as unknown as DOMRectList
      })
      const box = vi
        .spyOn(HTMLDivElement.prototype, 'getBoundingClientRect')
        .mockReturnValue({ top: -200, left: 10 } as DOMRect) // scrolled by 200 px
      onTestFinished(() => void vi.restoreAllMocks())
      hang({ title })
      expect(box).toHaveBeenCalled()
      expect(woven()).toMatchObject({ hillTop: 300, hillRight: 400 })
    })

    describe('that comes after it on the page', () => {
      /** Lets React fill the ref, and the cloth look at it. */
      const settled = () => act(async () => {})

      function Page({
        titled = true,
        mood = 'ember',
        tell,
      }: {
        titled?: boolean
        mood?: Mood
        tell?: (onHill: boolean) => void
      }) {
        const title = useRef<HTMLHeadingElement>(null)
        const [onHill, setOnHill] = useState(false)
        return (
          <>
            <Cloth
              mood={mood}
              world={grown}
              title={title}
              onPainted={(painted) => {
                tell?.(painted.onHill)
                setOnHill(painted.onHill)
              }}
            />
            {titled && <h1 ref={title}>{onHill ? 'light' : 'dark'}</h1>}
          </>
        )
      }
      const grown = world(28)

      it('finds it, whenever it appears', async () => {
        const { draws } = stubCanvas({ width: 800, height: 600 })
        const tell = vi.fn()
        const { rerender } = render(<Page tell={tell} />)
        await settled()
        expect(tell.mock.calls).toEqual([[true]])
        expect(draws()).toBe(1)
        rerender(<Page tell={tell} titled={false} />)
        await settled()
        expect(tell).toHaveBeenLastCalledWith(false)
        expect(draws()).toBe(2)
        rerender(<Page tell={tell} />)
        await settled()
        expect(tell).toHaveBeenLastCalledWith(true)
        expect(draws()).toBe(3)
      })

      it('gives it its color before the first picture is there', async () => {
        stubCanvas({ width: 800, height: 600 })
        const real = vi.mocked(stitch).getMockImplementation()!
        onTestFinished(() => void vi.mocked(stitch).mockImplementation(real))
        const colors: (string | null)[] = []
        vi.mocked(stitch).mockImplementation((...all) => {
          colors.push(document.querySelector('h1')!.textContent)
          return real(...all)
        })
        render(<Page />)
        await settled()
        expect(colors).toEqual(['light'])
      })

      it('says and paints nothing if it is gone before it could look', async () => {
        stubCanvas({ width: 800, height: 600 })
        const tell = vi.fn()
        const { unmount } = render(<Page tell={tell} />)
        unmount()
        await settled()
        expect(tell).not.toHaveBeenCalled()
        expect(pictures()).toBe(0)
      })

      it('paints only the latest of two renders', async () => {
        stubCanvas({ width: 800, height: 600 })
        const { rerender } = render(<Page />)
        rerender(<Page mood="sea" />)
        await settled()
        expect(pictures()).toBe(1)
        expect(woven().mood).toBe('sea')
      })
    })

    it('follows a title that moves on the cloth', () => {
      const fonts = stubFonts()
      const { draws, resize } = stubCanvas({ width: 800, height: 600 })
      const { title, place } = titleAt(300, 500, 400)
      const { change } = hang({ title })
      expect(draws()).toBe(1)

      place.top = 260 // a longer name, in one more line
      resize(800, 600)
      expect(draws()).toBe(2)
      expect(woven()).toMatchObject({ hillTop: 260, hillRight: 400 })

      place.right = 470 // its own font, wider in lines of the same height
      act(() => void fonts.loaded())
      expect(draws()).toBe(3)
      expect(woven()).toMatchObject({ hillRight: 470 })

      place.right = 350 // another name, which only the page knows of
      change({})
      expect(draws()).toBe(4)

      place.right = 350.4
      change({})
      expect(draws()).toBe(4)
    })

    it('says so when the world has grown onto the hill, before it is painted', () => {
      const { draws, resize } = stubCanvas({ width: 800, height: 600 })
      const animate = vi.spyOn(Element.prototype, 'animate')
      const told: [boolean, number][] = []
      const { change, shuttle } = hang({
        world: world(19),
        ...titleAt(300, 500),
        saves: 0,
        onPainted: ({ onHill }) => told.push([onHill, draws()]),
      })
      change({ world: world(20), saves: 1 })
      expect(told).toEqual([
        [false, 0],
        [true, 1],
      ])
      // No crossing and no fade: light text would lie on the old, light picture.
      expect(draws()).toBe(2)
      expect(shuttle).not.toBeVisible()

      resize(700, 600)
      change({ world: world(19) })
      wait(80)
      expect(told.at(-1)).toEqual([false, 2])
      expect(draws()).toBe(3)
      expect(animate).not.toHaveBeenCalled()
    })
  })

  describe('repaints', () => {
    it('for a new world, focus or width, with the old picture fading out', () => {
      const { draws, resize } = stubCanvas({ width: 800, height: 600 })
      const animate = vi.spyOn(Element.prototype, 'animate')
      const { change } = hang()
      expect(animate).not.toHaveBeenCalled() // there's no old picture yet

      change({ world: world(29) })
      wait(PAINTED)
      expect([pictures(), animate.mock.calls.length]).toEqual([2, 1])
      expect(animate.mock.lastCall![1]).toMatchObject({ duration: 900 })
      change({ focus: 'e3' })
      wait(PAINTED)
      expect([pictures(), animate.mock.calls.length]).toEqual([3, 2])
      expect(woven().focus).toBe('e3')

      const before = draws()
      resize(700, 600)
      wait(70)
      resize(650, 600)
      wait(70)
      expect(draws()).toBe(before)
      wait(10)
      expect([pictures(), animate.mock.calls.length]).toEqual([4, 3])
      expect(woven().width).toBe(650)
    })

    it('at once and without fading for a new mood, or day and night', async () => {
      // The text has changed its color already, and would lie on the old one.
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const root = document.documentElement
      root.dataset.theme = 'light'
      onTestFinished(() => void delete root.dataset.theme)
      const animate = vi.spyOn(Element.prototype, 'animate')
      const { change } = hang({ ...titleAt(300, 500), world: world(3) })
      change({ mood: 'sea' })
      expect(draws()).toBe(2)
      expect(woven()).toMatchObject({ mood: 'sea', night: false })
      await act(async () => {
        root.dataset.theme = 'dark'
      })
      expect(draws()).toBe(3)
      expect(woven().night).toBe(true)
      expect(animate).not.toHaveBeenCalled()
    })

    it('not without a reason', () => {
      const { draws, resize } = stubCanvas({ width: 800, height: 600 })
      const { change } = hang({ cover: undefined })
      change({ onPainted: () => {}, onOpen: () => {} })
      resize(700, 600)
      resize(800, 600) // back before anything was painted
      wait(500)
      expect(draws()).toBe(1)
    })

    it('for a new height', () => {
      const { resize } = stubCanvas({ width: 400, height: 800 })
      hang()
      resize(400, 420)
      wait(80)
      expect(pictures()).toBe(2)
      expect(woven().height).toBe(420)
    })

    it('waits for a size', () => {
      const onPainted = vi.fn()
      const { draws, resize } = stubCanvas({ width: 0, height: 0 })
      const { change } = hang({ onPainted })
      change({ mood: 'sea', saves: 1 })
      expect(draws()).toBe(0)
      expect(onPainted).not.toHaveBeenCalled()
      resize(800, 600)
      expect(draws()).toBe(1)

      resize(0, 0) // hidden for a while
      change({ mood: 'star' })
      wait(500)
      expect(draws()).toBe(1)
      resize(800, 600)
      expect(draws()).toBe(2)
      expect(woven().mood).toBe('star')
    })
  })

  describe('around a text field', () => {
    /** One with the focus, where a phone would show its keyboard. */
    function writeIn(tag = 'textarea', type?: string) {
      const field = document.createElement(tag)
      if (type) field.setAttribute('type', type)
      document.body.append(field)
      onTestFinished(() => field.remove())
      act(() => field.focus())
      expect(field).toHaveFocus()
      return { leave: () => act(() => field.blur()) }
    }
    const heights = () => vi.mocked(weave).mock.calls.map(([o]) => o.height)
    const SLID = 600 // the keyboard is gone, and what waited for it is done

    it('leaves the cloth alone while a keyboard comes, stays and goes', () => {
      const { draws, resize } = stubCanvas({ width: 400, height: 800 })
      const { change } = hang()
      const { leave } = writeIn()
      resize(400, 600)
      resize(400, 420)
      wait(3000)
      leave()
      change({}) // whatever is rendered now sees no field with the focus
      wait(150)
      resize(400, 610)
      change({})
      wait(150)
      resize(400, 800)
      wait(3000)
      expect(draws()).toBe(1)
    })

    it('leaves it alone also when the field renders the page as it loses the focus', () => {
      const { draws, resize } = stubCanvas({ width: 400, height: 800 })
      const same = world(28)
      function Page() {
        const [left, setLeft] = useState(false)
        return (
          <>
            <textarea data-left={left} onBlur={() => flushSync(() => setLeft(true))} />
            <Cloth mood="ember" world={same} />
          </>
        )
      }
      render(<Page />)
      const field = screen.getByRole('textbox')
      act(() => field.focus())
      resize(400, 420)
      act(() => field.blur())
      expect(field).toHaveAttribute('data-left', 'true')
      wait(300)
      resize(400, 800)
      wait(3000)
      expect(draws()).toBe(1)
    })

    it('loses no shuttle to a keyboard that goes away', () => {
      const { resize } = stubCanvas({ width: 400, height: 800 })
      const animate = vi.spyOn(Element.prototype, 'animate')
      const { change, shuttle } = hang({ saves: 0 })
      const { leave } = writeIn()
      resize(400, 420)
      wait(1000)
      leave()
      change({ world: world(29), saves: 1 }) // a tap on Save
      wait(300)
      expect(shuttle).toBeVisible()
      resize(400, 800)
      wait(400)
      expect(shuttle).toBeVisible()
      wait(CROSSED)
      expect(shuttle).not.toBeVisible()
      expect(heights()).toEqual([800, 800])
      expect(woven().world.count).toBe(29)
      expect(animate).toHaveBeenCalledTimes(1)
    })

    it('paints for a new mood with the height from before the keyboard', () => {
      const { resize } = stubCanvas({ width: 400, height: 800 })
      const { change } = hang()
      const { leave } = writeIn()
      resize(400, 420)
      change({ mood: 'sea' })
      leave()
      change({ mood: 'star' })
      expect(heights()).toEqual([800, 800, 800])
    })

    it('follows a window that gets taller, as no keyboard does that', () => {
      const { resize } = stubCanvas({ width: 800, height: 700 })
      const { change } = hang()
      writeIn()
      resize(800, 1000)
      wait(80)
      expect(heights()).toEqual([700, 1000])
      change({ still: true })
      resize(800, 1100)
      expect(heights()).toEqual([700, 1000, 1100])
    })

    it('ends at the full height when a phone is turned with its keyboard open', () => {
      const { resize } = stubCanvas({ width: 400, height: 800 })
      hang()
      const { leave } = writeIn()
      resize(400, 420)
      resize(800, 180)
      wait(1000)
      expect(woven()).toMatchObject({ width: 800, height: 180 })
      resize(800, 400) // its own button closes it, and the field keeps the focus
      wait(80)
      expect(woven()).toMatchObject({ width: 800, height: 400 })
      leave()
      wait(SLID)
      expect(heights()).toEqual([800, 180, 400])
    })

    it('looks again after the field: was it the window that got smaller?', () => {
      const { resize } = stubCanvas({ width: 800, height: 700 })
      hang()
      const { leave } = writeIn()
      resize(800, 500)
      wait(3000)
      expect(heights()).toEqual([700])
      leave()
      wait(300) // it could still be a keyboard
      expect(heights()).toEqual([700])
      wait(SLID)
      expect(heights()).toEqual([700, 500])
    })

    it('waits as long for a height that comes just after the field', () => {
      const { resize } = stubCanvas({ width: 800, height: 700 })
      hang()
      const { leave } = writeIn()
      leave()
      resize(800, 500)
      wait(300)
      expect(heights()).toEqual([700])
      wait(SLID)
      expect(heights()).toEqual([700, 500])
    })

    it.each([
      ['input', 'checkbox'],
      ['input', 'button'],
      ['button', 'button'],
    ])('expects no keyboard for an %s of type %s', (tag, type) => {
      const { resize } = stubCanvas({ width: 800, height: 700 })
      hang()
      const { leave } = writeIn(tag, type)
      resize(800, 500)
      wait(80)
      expect(heights()).toEqual([700, 500])
      leave()
      resize(800, 400)
      wait(80)
      expect(heights()).toEqual([700, 500, 400])
    })

    it.each([
      ['input', undefined],
      ['input', 'search'],
      ['input', 'number'],
    ])('expects one for an %s of type %s', (tag, type) => {
      const { resize } = stubCanvas({ width: 800, height: 700 })
      hang()
      writeIn(tag, type)
      resize(800, 500)
      wait(3000)
      expect(heights()).toEqual([700])
    })
  })

  describe('while someone types', () => {
    it('holds still, then shows the latest world', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const { change, shuttle } = hang({ saves: 0 })
      change({ still: true })
      change({ world: world(29), saves: 1 })
      change({ world: world(30), saves: 2 })
      wait(3000)
      expect(draws()).toBe(1)
      expect(shuttle).not.toBeVisible()
      change({ still: false })
      wait(CROSSED)
      expect(draws()).toBeGreaterThan(1)
      expect(woven().world.count).toBe(30)
    })

    it('stops the shuttle at once, and lets it cross again afterwards', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const { change, shuttle } = hang({ saves: 0 })
      change({ world: world(29), saves: 1 })
      frames(10)
      expect(shuttle).toBeVisible()
      change({ still: true })
      const before = draws()
      frames(30)
      expect(draws()).toBe(before)
      expect(shuttle).not.toBeVisible()

      change({ still: false })
      frames(2)
      expect(shuttle).toBeVisible()
      wait(CROSSED)
      expect(shuttle).not.toBeVisible()
      expect(woven().world.count).toBe(29)
    })

    it('stops a picture that is fading out, too', () => {
      stubCanvas({ width: 800, height: 600 })
      const fade = {
        playState: 'running',
        cancel: vi.fn(),
        pause: vi.fn(() => (fade.playState = 'paused')),
        play: vi.fn(() => (fade.playState = 'running')),
      }
      Element.prototype.animate = () => fade as unknown as Animation
      const { change } = hang()
      change({ world: world(29) })
      wait(PAINTED)
      change({ still: true })
      expect(fade.playState).toBe('paused')
      change({ still: false })
      expect(fade.playState).toBe('running')
      expect(fade.cancel).not.toHaveBeenCalled()

      // Playing one that is over would show the old picture again.
      fade.playState = 'finished'
      change({ still: true })
      change({ still: false })
      expect(fade.playState).toBe('finished')
    })

    it('still follows the width and the mood, at once and without fading', () => {
      const { draws, resize } = stubCanvas({ width: 800, height: 600 })
      const animate = vi.spyOn(Element.prototype, 'animate')
      const { change } = hang({ saves: 0 })
      change({ still: true, world: world(29), saves: 1 })
      resize(700, 600)
      expect(draws()).toBe(2)
      expect(woven()).toMatchObject({ width: 700, world: { count: 28 } })
      change({ mood: 'sea' })
      expect(draws()).toBe(3)
      expect(woven()).toMatchObject({ mood: 'sea', world: { count: 28 } })
      expect(animate).not.toHaveBeenCalled()
    })
  })

  describe('after a save', () => {
    it('sends the shuttle across three times, then shows the new world', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const { change, shuttle } = hang({ world: world(5), saves: 0 })
      const from = Math.max(...edge())
      change({ world: world(9), saves: 1 })
      const rows: number[] = []
      const seen: number[] = []
      for (let pass = 0; pass < 3; pass++) {
        frames(31) // most of 520 ms
        expect(shuttle).toBeVisible()
        seen.push(Number(/translate\((-?[\d.]+)px/.exec(shuttle.style.transform)![1]))
        rows.push(Math.max(...edge()))
        expect(weave).toHaveBeenCalledTimes(1) // so far it's all the old picture
        frames(3)
      }
      expect(seen[0]).toBeGreaterThan(600) // there,
      expect(seen[1]).toBeLessThan(200) // back,
      expect(seen[2]).toBeGreaterThan(600) // and there again
      expect(rows[0]).toBeGreaterThan(from)
      expect(rows[1]).toBeGreaterThan(rows[0])
      expect(rows[2]).toBeGreaterThan(rows[1])
      wait(200)
      expect(shuttle).not.toBeVisible()
      expect(woven().world.count).toBe(9)
      expect(Math.max(...edge())).toBe(rows[2])
      const after = draws()
      wait(3000)
      expect(draws()).toBe(after)
    })

    it('weaves the last three rows again if there are no new ones', () => {
      stubCanvas({ width: 800, height: 600 })
      const { change } = hang({ world: world(80), saves: 0 })
      const full = edge()
      change({ saves: 1 })
      frames(2)
      expect(edge()).toEqual(expect.arrayContaining([Math.max(...full) - 3]))
      wait(CROSSED)
      expect(edge()).toEqual(full)
    })

    it('crosses only once for several saves, and ends on the latest world', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const { change, shuttle } = hang({ saves: 0 })
      change({ world: world(29), saves: 1 })
      frames(5)
      change({ world: world(30), saves: 2 })
      frames(5)
      change({ world: world(31), saves: 3 })
      wait(CROSSED - 160)
      expect(shuttle).not.toBeVisible()
      expect(vi.getTimerCount()).toBe(0)
      expect(weave).toHaveBeenCalledTimes(2)
      expect(woven().world.count).toBe(31)
      const after = draws()
      wait(3000)
      expect(draws()).toBe(after)
    })

    it('has no shuttle for people who want less motion', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const animate = vi.spyOn(Element.prototype, 'animate')
      lessMotion()
      const { change, shuttle } = hang({ saves: 0 })
      change({ world: world(29), saves: 1 })
      frames(1)
      expect(draws()).toBe(2)
      expect(woven().world.count).toBe(29)
      expect(shuttle).not.toBeVisible()
      expect(animate).not.toHaveBeenCalled()
    })
  })

  describe('when nobody is waiting for the picture', () => {
    /** Lets stitching take time: 100 ms for a whole picture. Returns how much
     * of one was stitched since it was last asked, and on which canvas. */
    function slowStitching() {
      let now = 0
      let share = 0
      vi.spyOn(performance, 'now').mockImplementation(() => now)
      const real = vi.mocked(stitch).getMockImplementation()!
      vi.mocked(stitch).mockImplementation((ctx, picture, o) => {
        real(ctx, picture, o)
        const { width, height } = ctx.canvas
        const { x0 = 0, x1 = width, y0 = 0, y1 = height } = o.area ?? {}
        const wide = Math.min(width, x1) - Math.max(0, x0)
        const high = Math.min(height, y1) - Math.max(0, y0)
        const part = (wide * high) / (width * height)
        now += part * 100
        share += part
      })
      onTestFinished(() => {
        vi.mocked(performance.now).mockRestore()
        vi.mocked(stitch).mockImplementation(real)
      })
      return () => {
        const since = share
        share = 0
        return since
      }
    }

    it('never stitches a whole one in a single frame after a save', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const stitched = slowStitching()
      const { change, shuttle } = hang({ saves: 0 })
      expect(stitched()).toBeCloseTo(1) // the first picture is one that is waited for
      change({ world: world(29), saves: 1 })
      const each: number[] = []
      const shown: number[] = []
      for (let i = 0; i < 200 && vi.getTimerCount(); i++) {
        frames(1)
        each.push(stitched())
        if (shuttle.style.visibility === 'hidden') shown.push(draws())
      }
      expect(Math.max(...each)).toBeLessThan(0.2)
      // The picture is prepared out of sight, and comes in one piece at the end:
      // a copy of the old one that fades, and the new one.
      expect(shown.length).toBeGreaterThan(5)
      expect(new Set(shown.slice(0, -1)).size).toBe(1)
      expect(shown.at(-1)).toBe(shown[0] + 2)
      expect(woven().world.count).toBe(29)
      expect(each.slice(-shown.length).reduce((a, b) => a + b)).toBeGreaterThan(1)
    })

    it('drops it when someone types, and starts over with the latest world', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const stitched = slowStitching()
      const { change } = hang()
      change({ world: world(29) })
      frames(3)
      expect(pictures()).toBe(2)
      stitched()
      change({ still: true })
      change({ world: world(30) })
      frames(50)
      expect(stitched()).toBe(0)
      expect(draws()).toBe(1) // nothing half-done on the page
      change({ still: false })
      frames(50)
      expect(draws()).toBe(3)
      expect(pictures()).toBe(3)
      expect(woven().world.count).toBe(30)
      expect(stitched()).toBeGreaterThan(0.99)
    })

    it('does not send the shuttle again for a save it has already crossed for', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      slowStitching()
      const { change, shuttle } = hang({ saves: 0 })
      change({ world: world(29), saves: 1 })
      for (let i = 0; i < 200 && pictures() < 2; i++) frames(1)
      expect(pictures()).toBe(2)
      expect(shuttle).not.toBeVisible()
      frames(2)
      const before = draws()
      change({ still: true })
      frames(20)
      expect(draws()).toBe(before)
      change({ still: false })
      for (let i = 0; i < 40; i++) {
        frames(1)
        expect(shuttle).not.toBeVisible()
      }
      expect(draws()).toBe(before + 2)
      expect(woven().world.count).toBe(29)
    })

    it('drops it for something newer', () => {
      const { draws, resize } = stubCanvas({ width: 800, height: 600 })
      slowStitching()
      const { change } = hang()
      change({ world: world(29) })
      frames(3)
      change({ world: world(30) })
      frames(50)
      expect(draws()).toBe(3) // only the second one was ever shown
      expect(woven().world.count).toBe(30)

      change({ world: world(31) })
      frames(3)
      change({ mood: 'sea' })
      expect(draws()).toBe(4) // at once, and with the latest world
      expect(woven()).toMatchObject({ mood: 'sea', world: { count: 31 } })

      change({ world: world(32) })
      frames(3)
      for (let wide = 790; wide >= 700; wide -= 10) {
        resize(wide, 600)
        frames(3)
      }
      expect(draws()).toBe(4)
      frames(50)
      expect(draws()).toBe(6)
      expect(woven()).toMatchObject({ width: 700, world: { count: 32 } })
    })

    it('makes way for the shuttle when there is another save', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const stitched = slowStitching()
      const { change, shuttle } = hang({ saves: 0 })
      change({ world: world(29) })
      frames(3)
      change({ saves: 1 }) // the world with it is still on its way
      const each: number[] = []
      stitched()
      for (let i = 0; i < 90; i++) {
        frames(1)
        each.push(stitched())
        expect(shuttle).toBeVisible()
      }
      expect(Math.max(...each)).toBeLessThan(0.05) // the shuttle's rows only
      const before = draws()
      change({ world: world(30) })
      wait(CROSSED)
      expect(draws()).toBeGreaterThan(before)
      expect(woven().world.count).toBe(30)
      expect(pictures()).toBe(3)
    })

    it('is prepared as large as it will be shown', () => {
      stubCanvas({ width: 800, height: 600 })
      const { change } = hang()
      vi.stubGlobal('devicePixelRatio', 2) // the window is on another screen now
      onTestFinished(() => void vi.unstubAllGlobals())
      change({ world: world(29) })
      wait(PAINTED)
      const [{ canvas }, , { dpr }] = vi.mocked(stitch).mock.lastCall!
      expect([dpr, canvas.width, canvas.height]).toEqual([2, 1600, 1200])
    })

    it('does without it in a browser that gives no more canvases', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const animate = vi.spyOn(Element.prototype, 'animate')
      const { change, container } = hang()
      const asked: number[] = []
      vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(
        function (this: HTMLCanvasElement) {
          asked.push(this.width)
          return null
        },
      )
      change({ world: world(29) })
      expect(draws()).toBe(2) // in one go, and without a copy to fade
      expect(asked).toEqual([800, 800]) // a browser refuses because of the size
      expect(pictures()).toBe(2)
      expect(woven().world.count).toBe(29)
      expect(animate).not.toHaveBeenCalled()
      expect(container.querySelectorAll('canvas')[1].width).toBe(0)
    })

    it('goes on while the page only renders again', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      slowStitching()
      const { change } = hang()
      change({ world: world(29) })
      for (let i = 0; i < 20; i++) {
        frames(1)
        change({ onPainted: () => {} })
      }
      expect(pictures()).toBe(2)
      expect(draws()).toBe(3)
    })
  })

  describe('with cover art', () => {
    it('waits for it, then weaves it in', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const images = stubImages()
      const onPainted = vi.fn()
      hang({ cover: '/cover/thumb', onPainted })
      expect(images[0].src).toBe('/cover/thumb')
      expect(draws()).toBe(0)
      expect(onPainted).not.toHaveBeenCalled()
      act(() => images[0].onload!())
      expect(draws()).toBe(1)
      expect(woven().cover).toBeInstanceOf(Uint8ClampedArray)
      expect(onPainted).toHaveBeenCalledTimes(1)
    })

    it('weaves the normal picture if it fails', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const images = stubImages()
      hang({ cover: '/cover/thumb' })
      act(() => images[0].onerror!())
      expect(draws()).toBe(1)
      expect(woven().cover).toBeUndefined()
    })

    it('weaves the normal picture if the browser keeps images from being read', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const images = stubImages()
      const getContext = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
        return Object.assign(getContext.call(this, '2d') as object, {
          getImageData: () => {
            throw new DOMException('blocked', 'SecurityError')
          },
        }) as never
      }
      onTestFinished(() => {
        HTMLCanvasElement.prototype.getContext = getContext
      })
      hang({ cover: '/cover/thumb' })
      act(() => images[0].onload!())
      expect(draws()).toBe(1)
      expect(woven().cover).toBeUndefined()
    })

    it('keeps the old picture until a new cover is there, and until nobody types', () => {
      const { draws } = stubCanvas({ width: 800, height: 600 })
      const images = stubImages()
      const { change } = hang()
      change({ cover: '/a' })
      expect(draws()).toBe(1)
      change({ still: true })
      act(() => images[0].onload!())
      expect(draws()).toBe(1)
      change({ still: false })
      wait(PAINTED)
      expect(pictures()).toBe(2)
      expect(woven().cover).toBeDefined()
      change({ cover: '/b' })
      wait(PAINTED)
      expect(pictures()).toBe(2)
      change({ cover: undefined })
      expect(woven().cover).toBeUndefined()
    })
  })

  describe('with threads to open', () => {
    /** A place on the cloth where a thread shows, and that thread. */
    const somewhere = () => {
      const { picture, ends } = {
        picture: vi.mocked(weave).mock.results.at(-1)!.value,
        ends: edge(),
      }
      const c = 60
      for (let r = 0; r < ends[c]; r++) {
        const thread = picture.owner[r * picture.cols + c]
        if (thread >= 0)
          return {
            thread,
            at: {
              clientX: (c + 0.5) * picture.cw,
              clientY: r * picture.ch,
              pointerType: 'mouse',
            },
          }
      }
      throw new Error('no thread there')
    }
    const names = (container: HTMLElement) =>
      container.querySelector<HTMLElement>('[data-names]')!

    it('names a thread under the pointer and opens it on click', () => {
      stubCanvas({ width: 800, height: 600 })
      const onOpen = vi.fn()
      const { container, queryByText } = hang({ onOpen })
      const { thread, at } = somewhere()
      const name = `Entity ${thread}`
      expect(container.querySelector('path[d^="M"][stroke-width]')).toBeNull()

      fireEvent.pointerMove(names(container), at)
      expect(queryByText(name)).toBeInTheDocument()
      expect(container.querySelector('path[d^="M"][stroke-width]')).not.toBeNull()
      fireEvent.click(names(container), at)
      expect(onOpen.mock.calls).toEqual([[`e${thread}`]])

      fireEvent.pointerMove(names(container), { ...at, clientY: 590 })
      expect(queryByText(name)).toBeNull()
      fireEvent.click(names(container), { ...at, clientY: 590 })
      expect(onOpen).toHaveBeenCalledTimes(1)

      fireEvent.pointerMove(names(container), at)
      fireEvent.pointerLeave(names(container))
      expect(queryByText(name)).toBeNull()
    })

    it('has the name lie on whatever else is on the page, until the page scrolls', () => {
      stubCanvas({ width: 800, height: 600 })
      const { container } = hang({ onOpen: vi.fn() })
      const { thread, at } = somewhere()
      const name = () => screen.queryByText(`Entity ${thread}`)
      fireEvent.pointerMove(names(container), at)
      expect(container).not.toContainElement(name())
      expect(name()).toHaveAttribute('aria-hidden', 'true')
      fireEvent.scroll(container)
      expect(name()).toBeNull()
    })

    it('leaves fingers alone', () => {
      stubCanvas({ width: 800, height: 600 })
      const onOpen = vi.fn()
      const { container, queryByText } = hang({ onOpen })
      const { thread, at } = somewhere()
      fireEvent.pointerMove(names(container), { ...at, pointerType: 'touch' })
      fireEvent.click(names(container), at)
      expect(queryByText(`Entity ${thread}`)).toBeNull()
      expect(onOpen).not.toHaveBeenCalled()
    })

    it('forgets the thread when the picture changes', () => {
      stubCanvas({ width: 800, height: 600 })
      const { container, queryByText, change } = hang({ onOpen: vi.fn() })
      const { thread, at } = somewhere()
      fireEvent.pointerMove(names(container), at)
      change({ world: world(29) })
      wait(PAINTED)
      expect(queryByText(`Entity ${thread}`)).toBeNull()
    })

    it('has nothing to point at without onOpen, or while someone types', () => {
      stubCanvas({ width: 800, height: 600 })
      expect(names(hang().container)).toBeNull()
      const { container, change } = hang({ onOpen: vi.fn() })
      expect(names(container)).not.toBeNull()
      change({ still: true })
      expect(names(container)).toBeNull()
    })
  })

  describe('when the page is left', () => {
    it.each([
      'a resize',
      'a crossing',
      'a new picture',
      'a cover',
      'a text field',
    ])('leaves nothing of %s behind', (what) => {
      const { resize } = stubCanvas({ width: 800, height: 600 })
      const fonts = stubFonts()
      const images = stubImages()
      const onPainted = vi.fn()
      const { change, unmount } = hang({ onPainted, saves: 0 })
      if (what === 'a resize') resize(500, 600)
      if (what === 'a crossing') {
        change({ world: world(29), saves: 1 })
        frames(3)
      }
      if (what === 'a new picture') change({ world: world(29) })
      if (what === 'a cover') change({ cover: '/a' })
      const field = document.body.appendChild(document.createElement('textarea'))
      onTestFinished(() => field.remove())
      if (what === 'a text field') fireEvent.focusOut(field)
      const done = () => [pictures(), onPainted.mock.calls.length]
      const before = done()
      unmount()
      expect(vi.getTimerCount()).toBe(0)
      expect(images.every((i) => !i.onload && !i.onerror)).toBe(true)
      resize(300, 300)
      fonts.loaded()
      fireEvent.focusOut(field)
      expect(vi.getTimerCount()).toBe(0)
      wait(3000)
      expect(done()).toEqual(before)
    })

    it('starts over cleanly when React runs its effects twice', () => {
      const { resize, draws } = stubCanvas({ width: 800, height: 600 })
      const images = stubImages()
      const onPainted = vi.fn()
      const { unmount } = render(
        <StrictMode>
          <Cloth mood="ember" world={world(28)} cover="/a" onPainted={onPainted} />
        </StrictMode>,
      )
      expect(images.filter((i) => i.onload)).toHaveLength(1)
      act(() => images.find((i) => i.onload)!.onload!())
      expect(draws()).toBe(1)
      expect(onPainted).toHaveBeenCalledTimes(1)
      resize(500, 600)
      wait(80)
      expect(pictures()).toBe(2)
      unmount()
      expect(vi.getTimerCount()).toBe(0)
    })
  })
})
