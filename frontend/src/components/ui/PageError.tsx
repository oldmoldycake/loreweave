import { Card } from './Card'
import { LinkButton } from './Button'

/** In-app, page-level error state — a query/mutation failed and the page has
 * nothing useful to show in its place. Mirrors `components/NotFoundPage.tsx`'s
 * Card + font-display heading + recovery `LinkButton`, but (unlike that
 * standalone route) composes inline inside an already-chromed page, so it
 * skips the full-viewport `min-h-screen` wrapper in favor of the `px-4 py-10
 * text-center` spacing the call sites already use. */
export function PageError({
  heading = 'Something went wrong',
  message,
  action = { label: 'Back to your worlds', to: '/' },
}: {
  heading?: string
  message: string
  action?: { label: string; to: string }
}) {
  return (
    <div className="px-4 py-10 text-center">
      <Card className="mx-auto max-w-md">
        <h1 className="mb-2 font-display text-xl font-semibold text-ink">{heading}</h1>
        <p className="mb-4 text-sm text-ink-muted">{message}</p>
        <LinkButton to={action.to}>{action.label}</LinkButton>
      </Card>
    </div>
  )
}
