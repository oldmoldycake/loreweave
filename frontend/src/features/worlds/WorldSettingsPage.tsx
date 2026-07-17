import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { getWorldOptions } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { ErrorText } from '../../components/ui'
import CalendarsSection from '../calendars/CalendarsSection'
import InvitationsSection from './InvitationsSection'
import MembersSection from './MembersSection'
import { useWorldRole } from './useWorldRole'

export default function WorldSettingsPage() {
  const { worldId } = useParams()
  const world = useQuery(getWorldOptions({ path: { world_id: worldId! } }))
  const { isOwner } = useWorldRole(worldId)

  if (world.isError)
    return (
      <div className="px-4 py-10 text-center">
        <ErrorText>{errorDetail(world.error, 'World not found')}</ErrorText>
      </div>
    )

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-semibold text-ink">
          {world.data ? `${world.data.name} — members` : 'Members'}
        </h1>
        <Link
          to={`/worlds/${worldId}`}
          className="text-sm text-primary hover:underline"
        >
          Back to dashboard
        </Link>
      </div>
      <MembersSection worldId={worldId!} isOwner={isOwner} />
      {isOwner && <InvitationsSection worldId={worldId!} />}
      <CalendarsSection worldId={worldId!} isOwner={isOwner} />
    </div>
  )
}
