import type { ReactNode } from 'react'

// Backend emits «match» markers (never HTML) — see _HEADLINE_OPTS in
// backend/app/services/search.py. Render them as <mark> safely.
export function renderSnippet(snippet: string): ReactNode[] {
  return snippet.split(/«([^»]*)»/).map((part, i) =>
    i % 2 === 1 ? <mark key={i}>{part}</mark> : part,
  )
}
