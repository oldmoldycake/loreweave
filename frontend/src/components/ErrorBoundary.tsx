import { Component, type ReactNode } from 'react'
import { Button, Card } from './ui'

/** Last-resort catch for render/lifecycle throws — without it a single
 * component error blanks the entire React root (bit us live in v1.8's
 * public-graph walkthrough). Class component: React has no hook API for
 * error boundaries. */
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
    return (
      <div className="flex min-h-screen items-center justify-center bg-ground px-4">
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
}
