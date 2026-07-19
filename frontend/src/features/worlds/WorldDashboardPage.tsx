import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { getWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Card, ErrorText, SkeletonCards } from '../../components/ui'
import { formatRelativeTime } from './relativeTime'

export default function WorldDashboardPage() {
  const { worldId } = useParams()
  const world = useQuery(getWorldOptions({ path: { world_id: worldId! } }))

  if (world.isPending) {
    return <div className="mx-auto max-w-4xl px-4 py-10"><SkeletonCards count={5} /></div>
  }
  if (world.isError) {
    return (
      <div className="px-4 py-10 text-center">
        <ErrorText>{errorDetail(world.error, 'World not found')}</ErrorText>
        <Link className="mt-2 inline-block text-sm text-primary hover:underline" to="/">
          Back to your worlds
        </Link>
      </div>
    )
  }

  const edited = formatRelativeTime(world.data.last_entity_edit)

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <header>
        <h1 className="font-display text-2xl font-semibold text-ink">{world.data.name}</h1>
        {world.data.description && (
          <p className="mt-1 text-sm text-ink-muted">{world.data.description}</p>
        )}
        <p className="mt-2 text-xs text-ink-faint">
          {world.data.entity_count} {world.data.entity_count === 1 ? 'entity' : 'entities'}
          {edited && ` · edited ${edited}`}
        </p>
      </header>
      <section className="grid gap-3 sm:grid-cols-3">
        <Link to={`/worlds/${worldId}/entities`}>
          <Card className="h-full transition-colors hover:border-primary/50">
            <h2 className="font-display font-medium text-ink">Entities</h2>
            <p className="mt-1 text-xs text-ink-muted">People, places, events and more</p>
          </Card>
        </Link>
        <Link to={`/worlds/${worldId}/types`}>
          <Card className="h-full transition-colors hover:border-primary/50">
            <h2 className="font-display font-medium text-ink">Types & fields</h2>
            <p className="mt-1 text-xs text-ink-muted">
              Shape your own entity types, fields and templates
            </p>
          </Card>
        </Link>
        <Link to={`/worlds/${worldId}/settings`}>
          <Card className="h-full transition-colors hover:border-primary/50">
            <h2 className="font-display font-medium text-ink">Settings</h2>
            <p className="mt-1 text-xs text-ink-muted">
              Members, invitations and calendars
            </p>
          </Card>
        </Link>
        <Link to={`/worlds/${worldId}/timeline`}>
          <Card className="h-full transition-colors hover:border-primary/50">
            <h2 className="font-display font-medium text-ink">Timeline</h2>
            <p className="mt-1 text-xs text-ink-muted">
              Dated events in order, from first year to last
            </p>
          </Card>
        </Link>
        <Link to={`/worlds/${worldId}/graph`}>
          <Card className="h-full transition-colors hover:border-primary/50">
            <h2 className="font-display font-medium text-ink">Graph</h2>
            <p className="mt-1 text-xs text-ink-muted">
              Explore the web of connections between entities
            </p>
          </Card>
        </Link>
      </section>
    </div>
  )
}
