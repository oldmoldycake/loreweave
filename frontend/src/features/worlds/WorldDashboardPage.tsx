import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { getWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Card, ErrorText } from '../../components/ui'

const UPCOMING = [
  { title: 'Relationships', hint: 'The web between everything — coming in v0.3' },
  { title: 'Graph', hint: 'Visual exploration — coming in v0.3' },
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
        {UPCOMING.map((item) => (
          <Card key={item.title} className="bg-stone-50/50">
            <h2 className="font-medium text-stone-400">{item.title}</h2>
            <p className="mt-1 text-xs text-stone-400">{item.hint}</p>
          </Card>
        ))}
      </section>
    </div>
  )
}
