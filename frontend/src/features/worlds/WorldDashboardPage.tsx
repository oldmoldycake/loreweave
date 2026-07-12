import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { getWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Card, ErrorText } from '../../components/ui'

const LIVE_HINTS = [
  { title: 'Relationships', hint: 'Connect entities from any entity page' },
  { title: 'Graph', hint: 'Open an entity and press "View graph" to see its web' },
]

export default function WorldDashboardPage() {
  const { worldId } = useParams()
  const world = useQuery(getWorldOptions({ path: { world_id: worldId! } }))

  if (world.isPending) {
    return <p className="px-4 py-10 text-center text-sm text-ink-faint">Loading…</p>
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

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <header>
        <h1 className="font-display text-2xl font-semibold text-ink">{world.data.name}</h1>
        {world.data.description && (
          <p className="mt-1 text-sm text-ink-muted">{world.data.description}</p>
        )}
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
            <h2 className="font-display font-medium text-ink">Members</h2>
            <p className="mt-1 text-xs text-ink-muted">
              Invite collaborators and manage roles
            </p>
          </Card>
        </Link>
        {LIVE_HINTS.map((item) => (
          <Link key={item.title} to={`/worlds/${worldId}/entities`}>
            <Card className="h-full transition-colors hover:border-primary/50">
              <h2 className="font-display font-medium text-ink">{item.title}</h2>
              <p className="mt-1 text-xs text-ink-muted">{item.hint}</p>
            </Card>
          </Link>
        ))}
      </section>
    </div>
  )
}
