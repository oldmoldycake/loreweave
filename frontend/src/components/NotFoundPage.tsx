import { Card, LinkButton } from './ui'

/** Shared 404: unmatched routes and "world existence is private" 404s from
 * the private API both land here (see CLAUDE.md's non-members-get-404
 * pattern) — never reveal which case it is.
 *
 * `action` lets callers with more context (e.g. the public tree, which knows
 * which world it's under) swap the dead-end "Back to your worlds" link for
 * something that routes the visitor somewhere real. Defaults to the pinned
 * copy so every pre-existing call site renders byte-identically. */
export default function NotFoundPage({
  action = { label: 'Back to your worlds', to: '/' },
}: {
  action?: { label: string; to: string }
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-ground px-4">
      <Card className="w-full max-w-md text-center">
        <h1 className="mb-4 font-display text-xl font-semibold text-ink">
          This page doesn't exist — or you don't have access.
        </h1>
        <LinkButton to={action.to}>{action.label}</LinkButton>
      </Card>
    </div>
  )
}
