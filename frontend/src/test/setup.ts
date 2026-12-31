import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import { client } from '../api/generated/client.gen'
import '../api/client'

// Without vitest globals, RTL cannot auto-register its cleanup hook.
afterEach(cleanup)

// Node's fetch rejects relative URLs, so give the generated client an
// absolute base for tests (requests are stubbed; the host never resolves).
client.setConfig({ baseUrl: 'http://test' })

// jsdom lacks the Range/point measurement APIs CodeMirror's EditorView uses.
const rectList = () =>
  Object.assign([], { item: () => null }) as unknown as DOMRectList
Range.prototype.getClientRects = rectList
Range.prototype.getBoundingClientRect = () =>
  ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0,
     toJSON: () => ({}) }) as DOMRect
document.elementFromPoint = () => null

// jsdom has no media queries; here the system asks for nothing.
window.matchMedia = (query: string) =>
  Object.assign(new EventTarget(), { matches: false, media: query }) as MediaQueryList

// Nor can it paint, and it says so in the output each time. What draws has to
// do without a canvas anyway; test/canvas.ts has one for tests that need it.
HTMLCanvasElement.prototype.getContext = () => null
