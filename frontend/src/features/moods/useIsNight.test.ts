import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useIsNight } from './useIsNight'

const root = document.documentElement

/** A system that can change between light and dark. */
function stubSystem(dark: boolean) {
  const media = Object.assign(new EventTarget(), { matches: dark })
  vi.stubGlobal('matchMedia', () => media)
  return (next: boolean) => {
    media.matches = next
    media.dispatchEvent(new Event('change'))
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete root.dataset.theme
})

describe('useIsNight', () => {
  it('follows the system while the person has not chosen', () => {
    const setSystemDark = stubSystem(false)
    const { result } = renderHook(useIsNight)
    expect(result.current).toBe(false)
    act(() => setSystemDark(true))
    expect(result.current).toBe(true)
  })

  it("puts the person's choice above the system", async () => {
    stubSystem(true)
    root.dataset.theme = 'light'
    const { result } = renderHook(useIsNight)
    expect(result.current).toBe(false)
    act(() => {
      root.dataset.theme = 'dark'
    })
    await waitFor(() => expect(result.current).toBe(true))
  })
})
