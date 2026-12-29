import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { IconHistory } from '@tabler/icons-react'
import {
  getEntityOptions,
  listEntityVersionsInfiniteOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Badge, Button, EmptyState, ErrorText, PageError, SkeletonDetail } from '../../components/ui'
import { formatRelativeTime } from '../worlds/relativeTime'
import { authorName, changesLabel, savedAt } from './versions'

const PAGE_SIZE = 50

export default function EntityHistoryPage() {
  const { worldId, entityId } = useParams()
  const path = { world_id: worldId!, entity_id: entityId! }
  const entityUrl = `/worlds/${worldId}/entities/${entityId}`

  const entity = useQuery(getEntityOptions({ path }))
  const versions = useInfiniteQuery({
    ...listEntityVersionsInfiniteOptions({ path, query: { limit: PAGE_SIZE } }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, page) => sum + page.items.length, 0)
      return loaded < lastPage.total ? loaded : undefined
    },
  })

  if (entity.isPending || versions.isPending) return <SkeletonDetail />
  if (entity.isError || !versions.data)
    return (
      <PageError
        message={errorDetail(entity.error ?? versions.error, 'Could not load the history')}
        action={{ label: 'Back to entities', to: `/worlds/${worldId}/entities` }}
      />
    )

  const items = versions.data.pages.flatMap((page) => page.items)

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div>
        <Link to={entityUrl} className="text-sm text-primary hover:underline">
          ← {entity.data.name}
        </Link>
        <h1 className="mt-1 font-display text-2xl font-semibold text-ink">History</h1>
        <p className="mt-1 text-sm text-ink-muted">
          What this entity said after each change. Tags, images and relationships aren't in here.
        </p>
      </div>

      {items.length === 0 ? (
        <EmptyState icon={IconHistory}>
          Nothing here yet. From its next change on, what it said before is kept.
        </EmptyState>
      ) : (
        <ol className="divide-y divide-hairline rounded border border-hairline bg-surface">
          {items.map((version, i) => (
            <li key={version.number}>
              <Link
                to={`${entityUrl}/history/${version.number}`}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
              >
                <span className="flex items-center gap-2 text-sm font-medium text-ink">
                  {changesLabel(version)}
                  {i === 0 && <Badge color="var(--color-primary)">Current</Badge>}
                </span>
                <span className="text-xs text-ink-muted" title={savedAt(version.created_at)}>
                  {authorName(version.author)} · {formatRelativeTime(version.created_at)}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}

      <ErrorText>
        {versions.isError ? errorDetail(versions.error, 'Could not load more') : null}
      </ErrorText>
      {versions.hasNextPage && (
        <div className="text-center">
          <Button
            variant="secondary"
            disabled={versions.isFetchingNextPage}
            onClick={() => versions.fetchNextPage()}
          >
            Show more
          </Button>
        </div>
      )}
    </div>
  )
}
