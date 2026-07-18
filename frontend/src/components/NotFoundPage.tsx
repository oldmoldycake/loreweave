import { Card, LinkButton } from './ui'

/** Shared 404: unmatched routes and "world existence is private" 404s from
 * the private API both land here (see CLAUDE.md's non-members-get-404
 * pattern) — never reveal which case it is. */
export default function NotFoundPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-ground px-4">
      <Card className="w-full max-w-md text-center">
        <h1 className="mb-4 font-display text-xl font-semibold text-ink">
          This page doesn't exist — or you don't have access.
        </h1>
        <LinkButton to="/">Back to your worlds</LinkButton>
      </Card>
    </div>
  )
}
