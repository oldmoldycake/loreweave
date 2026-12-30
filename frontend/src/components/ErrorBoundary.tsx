import { Component, type ReactNode } from 'react'
import { BrandMark, Button, Card } from './ui'

/** What's left to show after an error that nothing else caught. */
export function SomethingWentWrong() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ground px-4">
      <BrandMark />
      <Card className="w-full max-w-md text-center">
        <h1 className="mb-2 font-display text-xl font-semibold text-ink">
          Something went wrong.
        </h1>
        <p className="mb-4 text-sm text-ink-muted">
          The error has been logged to the browser console.
        </p>
        <Button type="button" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </Card>
    </div>
  )
}

/** Last-resort catch for render/lifecycle throws — without it a single
 * component error blanks the entire React root (bit us live in v1.8's
 * public-graph walkthrough). Class component: React has no hook API for
 * error boundaries.
 *
 * Mounted exactly once, wrapping the entire `<Routes>` tree in App.tsx — so
 * when the fallback below renders, it has REPLACED the whole tree, AppLayout
 * header included. There's no scenario where this fallback and AppLayout's
 * own wordmark are both on screen, so showing the brand block here is always
 * safe (unlike NotFoundPage, which can render nested inside AppLayout). */
export default class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error: unknown, info: unknown) {
    console.error('Unhandled render error', error, info)
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return <SomethingWentWrong />
  }
}
