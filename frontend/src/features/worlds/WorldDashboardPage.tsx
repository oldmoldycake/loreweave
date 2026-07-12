import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { getWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Card, ErrorText } from '../../components/ui'

const LIVE_HINTS = [
  { title: 'Relationships', hint: 'Connect entities from any entity page' },
  { title: 'Graph', hint: 'View any entity’s web via "View graph" on its page' },
]

export default function WorldDashboardPage() {
  const { worldId } = useParams()
  const world = useQuery(getWorldOptions({ path: { world_id: worldId! } }))

  if (world.isPending) {
    return <p className="px-4 py-10 text-center text-sm text-stone-400">Loading…</p>
  }
  if (world.isError) {
    return (
      <div className="px-4 py-10 text-center">
        <ErrorText>{errorDetail(world.error, 'World not found')}</ErrorText>
        <Link className="mt-2 inline-block text-sm text-indigo-600 hover:underline" to="/">
          Back to your worlds
        </Link>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <header>
        <h1 className="text-2xl font-semibold text-stone-900">{world.data.name}</h1>
        {world.data.description && (
          <p className="mt-1 text-sm text-stone-500">{world.data.description}</p>
        )}
      </header>
      <section className="grid gap-3 sm:grid-cols-3">
        <Link to={`/worlds/${worldId}/entities`}>
          <Card className="h-full transition-colors hover:border-indigo-300">
            <h2 className="font-medium text-stone-900">Entities</h2>
            <p className="mt-1 text-xs text-stone-500">People, places, events and more</p>
          </Card>
        </Link>
        <Link to={`/worlds/${worldId}/types`}>
          <Card className="h-full transition-colors hover:border-indigo-300">
            <h2 className="font-medium text-stone-900">Types & fields</h2>
            <p className="mt-1 text-xs text-stone-500">
              Custom entity types, custom fields, templates
            </p>
          </Card>
        </Link>
        <Link to={`/worlds/${worldId}/settings`}>
          <Card className="h-full transition-colors hover:border-indigo-300">
            <h2 className="font-medium text-stone-900">Members</h2>
            <p className="mt-1 text-xs text-stone-500">
              Roles, invitations, leaving the world
            </p>
          </Card>
        </Link>
        {LIVE_HINTS.map((item) => (
          <Link key={item.title} to={`/worlds/${worldId}/entities`}>
            <Card className="h-full transition-colors hover:border-indigo-300">
              <h2 className="font-medium text-stone-900">{item.title}</h2>
              <p className="mt-1 text-xs text-stone-500">{item.hint}</p>
            </Card>
          </Link>
        ))}
      </section>
    </div>
  )
}
