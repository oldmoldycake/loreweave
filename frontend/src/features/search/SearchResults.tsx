import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { searchWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Card, ErrorText } from '../../components/ui'
import { renderSnippet } from './snippet'

export default function SearchResults({ worldId, query }: { worldId: string; query: string }) {
  const results = useQuery({
    ...searchWorldOptions({ path: { world_id: worldId }, query: { q: query } }),
    placeholderData: (prev) => prev,
  })

  if (results.isPending) return <p className="text-sm text-ink-muted">Searching…</p>
  if (results.isError) return <ErrorText>{errorDetail(results.error)}</ErrorText>
  if (results.data.length === 0)
    return <p className="text-sm text-ink-muted">No matches for “{query}”.</p>

  return (
    <ul className="space-y-3">
      {results.data.map((r) => (
        <li key={r.id}>
          <Link to={`/worlds/${worldId}/entities/${r.id}`} className="block">
            <Card className="transition-colors hover:border-primary/50">
              <h2 className="font-display font-medium text-ink">{r.name}</h2>
              <p className="mt-1 text-sm text-ink-muted">{renderSnippet(r.snippet)}</p>
            </Card>
          </Link>
        </li>
      ))}
    </ul>
  )
}
