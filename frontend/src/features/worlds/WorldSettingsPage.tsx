import { lazy, Suspense } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { getWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { PageError, Skeleton } from '../../components/ui'
import CalendarsSection from '../calendars/CalendarsSection'
import DeleteWorldSection from './DeleteWorldSection'
import ExportWorldSection from './ExportWorldSection'
import InvitationsSection from './InvitationsSection'
import MembersSection from './MembersSection'
import PublicSharingCard from './PublicSharingCard'
import WorldCoverCard from './WorldCoverCard'
import WorldDetailsSection from './WorldDetailsSection'
import { useWorldRole } from './useWorldRole'

// The weaving code comes with it.
const MoodCard = lazy(() => import('../moods/MoodCard'))

export default function WorldSettingsPage() {
  const { worldId } = useParams()
  const world = useQuery(getWorldOptions({ path: { world_id: worldId! } }))
  const { canEdit, isOwner } = useWorldRole(worldId)

  if (world.isError) return <PageError message={errorDetail(world.error, 'World not found')} />

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <h1 className="font-display text-2xl font-semibold text-ink">
        {world.data ? `${world.data.name} — settings` : 'Settings'}
      </h1>
      {canEdit && world.data && <WorldDetailsSection key={worldId} world={world.data} />}
      {canEdit && world.data && (
        <Suspense fallback={<Skeleton className="h-56 w-full" />}>
          <MoodCard key={worldId} world={world.data} />
        </Suspense>
      )}
      <MembersSection worldId={worldId!} isOwner={isOwner} />
      {canEdit && <WorldCoverCard worldId={worldId!} />}
      {isOwner && <InvitationsSection worldId={worldId!} />}
      {isOwner && <PublicSharingCard worldId={worldId!} />}
      <CalendarsSection worldId={worldId!} isOwner={isOwner} />
      {isOwner && <ExportWorldSection worldId={worldId!} />}
      {isOwner && world.data && <DeleteWorldSection world={world.data} />}
    </div>
  )
}
