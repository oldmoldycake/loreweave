import { act } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'

/**
 * Lets pages paint in jsdom, which has neither canvases nor sizes: until the
 * test ends every element is as large as `size`, and `draws` counts how often
 * something was drawn on a canvas in the page. What is prepared on one that
 * isn't in the page yet doesn't count.
 */
export function stubCanvas(size: { width: number; height: number }) {
  let { width, height } = size
  let draws = 0

  const context = (canvas: HTMLCanvasElement) => ({
    canvas,
    createImageData: (w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h,
    }),
    putImageData: () => void (canvas.isConnected && draws++),
    fillRect: () => {},
    drawImage: () => void (canvas.isConnected && draws++),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4).fill(200),
    }),
  })
  const spies = [
    vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement) {
        return context(this) as never
      }),
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => width),
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => height),
  ]

  const watched = new Map<Element, () => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      targets: Element[] = []
      callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      // As in a browser, the first call comes without any change.
      observe(target: Element) {
        this.targets.push(target)
        const call = () =>
          this.callback(
            [{ target, contentRect: { width, height } } as ResizeObserverEntry],
            this as never,
          )
        watched.set(target, call)
        call()
      }
      unobserve(target: Element) {
        watched.delete(target)
      }
      disconnect() {
        this.targets.forEach((t) => watched.delete(t))
      }
    },
  )
  // Nothing here moves by itself; tests that care look at the calls.
  const animate = Element.prototype.animate
  Element.prototype.animate = () =>
    ({ cancel() {}, pause() {}, play() {} }) as unknown as Animation

  onTestFinished(() => {
    spies.forEach((spy) => spy.mockRestore())
    vi.unstubAllGlobals()
    Element.prototype.animate = animate
  })

  return {
    draws: () => draws,
    resize: (w: number, h: number) => {
      ;[width, height] = [w, h]
      act(() => [...watched.values()].forEach((call) => call()))
    },
  }
}
