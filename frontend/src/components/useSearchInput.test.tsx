import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useSearchInput } from './useSearchInput'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function Page() {
  const { input, setInput } = useSearchInput()
  return <input aria-label="search" value={input} onChange={(e) => setInput(e.target.value)} />
}

/** The page at the last of `entries`. After `hold()`, a new address is only
 * shown once its turn comes with `land()`, as when React is busy. */
function renderSearch(...entries: string[]) {
  const waiting: (() => void)[] = []
  let held = false
  const loader = () =>
    held ? new Promise<null>((resolve) => waiting.push(() => resolve(null))) : null
  const router = createMemoryRouter(
    [{ path: '/worlds/:worldId/entities', element: <Page />, loader, hydrateFallbackElement: <></> }],
    { initialEntries: entries.length ? entries : ['/worlds/w1/entities'] },
  )
  render(<RouterProvider router={router} />)
  return {
    hold: () => void (held = true),
    land: () => act(async () => waiting.shift()!()),
    go: (to: string | number) =>
      act(async () => {
        await (typeof to === 'number' ? router.navigate(to) : router.navigate(to))
      }),
    address: () => router.state.location.search,
  }
}

const box = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'search' })
const type = (value: string) => fireEvent.change(box(), { target: { value } })
const wait = (ms = 250) => act(() => vi.advanceTimersByTimeAsync(ms))
const settle = () => act(async () => {})

it('writes the text to the address after a pause, next to what is there', async () => {
  const page = renderSearch('/worlds/w1/entities?type=place')
  await settle()
  type('mar')
  await wait(249)
  expect(page.address()).toBe('?type=place')
  await wait(1)
  expect(page.address()).toBe('?type=place&q=mar')
  type('   ')
  await wait()
  expect(page.address()).toBe('?type=place')
  expect(box()).toHaveValue('   ')
})

it('keeps a space at the end while the text goes to the address', async () => {
  const page = renderSearch()
  await settle()
  type('the ')
  await wait()
  expect(page.address()).toBe('?q=the+')
  expect(box()).toHaveValue('the ')
})

it('keeps a letter typed before the address has caught up', async () => {
  const page = renderSearch()
  await settle()
  page.hold()
  type('mar')
  await wait()
  type('mara')
  await page.land()
  expect(box()).toHaveValue('mara')
  await wait()
  await page.land()
  expect(page.address()).toBe('?q=mara')
  expect(box()).toHaveValue('mara')
})

it('keeps the text when a second write starts before the first has landed', async () => {
  const page = renderSearch()
  await settle()
  page.hold()
  type('mar')
  await wait()
  type('mara')
  await wait()
  type('marav')
  // The router drops the first navigation for the second.
  await page.land()
  await page.land()
  expect(page.address()).toBe('?q=mara')
  expect(box()).toHaveValue('marav')
})

it('shows the older search after Back, and the newer one after Forward', async () => {
  const page = renderSearch('/worlds/w1/entities?q=ael', '/worlds/w1/entities')
  await settle()
  type('mar')
  await wait()
  await page.go(-1)
  expect(box()).toHaveValue('ael')
  await wait()
  // The entry gone to was last written by this page, with the same text as
  // the one before it, and is still shown as it is.
  await page.go(1)
  expect(box()).toHaveValue('mar')
  await page.go(-1)
  expect(box()).toHaveValue('ael')
})

it('lets Back win over text that was not written yet', async () => {
  const page = renderSearch('/worlds/w1/entities?q=ael', '/worlds/w1/entities?q=mar')
  await settle()
  type('mara')
  await page.go(-1)
  await wait()
  expect(box()).toHaveValue('ael')
  expect(page.address()).toBe('?q=ael')

  // Also when the search is the same there.
  await page.go('/worlds/w1/entities?q=ael&type=place')
  type('aels')
  await page.go(-1)
  await wait()
  expect(box()).toHaveValue('ael')
  expect(page.address()).toBe('?q=ael')
})

it('brings a cleared search back with Back', async () => {
  const page = renderSearch('/worlds/w1/entities?q=mar', '/worlds/w1/entities?q=mar&type=place')
  await settle()
  type('')
  await wait()
  expect(page.address()).toBe('?type=place')
  await page.go(-1)
  expect(box()).toHaveValue('mar')
})

it('follows a link that changes or drops the search, and ignores one that keeps it', async () => {
  const page = renderSearch()
  await settle()
  type('mar')
  await wait()
  type('mara')
  await page.go('/worlds/w1/entities?q=mar&type=place')
  expect(box()).toHaveValue('mara')
  await wait()
  expect(page.address()).toBe('?q=mara&type=place')

  type('marav')
  await page.go('/worlds/w1/entities')
  expect(box()).toHaveValue('')
  await wait()
  expect(page.address()).toBe('')
  await page.go('/worlds/w1/entities?q=ael')
  expect(box()).toHaveValue('ael')
})

it.each([
  ['/worlds/w2/entities', ''],
  ['/worlds/w2/entities?q=ael', 'ael'],
])('shows only what %s says after coming from another world', async (to, text) => {
  const page = renderSearch()
  await settle()
  type('mar')
  await page.go(to)
  expect(box()).toHaveValue(text)
  await wait()
  expect(page.address()).toBe(text && `?q=${text}`)
})
