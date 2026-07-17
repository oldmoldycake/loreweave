import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import {
  listMembersOptions,
  listMembersQueryKey,
  removeMemberMutation,
  updateMemberRoleMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText } from '../../components/ui'
import { useMe } from '../auth/useAuth'

export default function MembersSection({
  worldId,
  isOwner,
}: {
  worldId: string
  isOwner: boolean
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const me = useMe()
  const members = useQuery(listMembersOptions({ path: { world_id: worldId } }))
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listMembersQueryKey({ path: { world_id: worldId } }),
    })
  const changeRole = useMutation({ ...updateMemberRoleMutation(), onSuccess: invalidate })
  const remove = useMutation({
    ...removeMemberMutation(),
    onSuccess: (_data, variables) => {
      if (variables.path.user_id === me.data?.id) {
        // Leaving the world: local caches are all world-scoped garbage now.
        queryClient.clear()
        navigate('/')
        return
      }
      invalidate()
    },
  })
  const failed = [changeRole, remove].find((m) => m.isError)

  return (
    <Card>
      <h2 className="mb-3 font-display font-medium text-ink">Members</h2>
      {members.isError && (
        <ErrorText>{errorDetail(members.error, 'Could not load members')}</ErrorText>
      )}
      {members.isPending && <p className="text-sm text-ink-faint">Loading…</p>}
      <ul className="space-y-2">
        {(members.data ?? []).map((m) => (
          <li key={m.user_id} className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-ink">{m.display_name}</span>
            <span className="text-xs text-ink-faint">{m.email}</span>
            {m.role === 'owner' ? (
              <span className="rounded-full bg-note-wash px-2 py-0.5 text-xs font-medium text-note-ink">
                <span aria-hidden>♛</span> owner
              </span>
            ) : isOwner ? (
              <select
                aria-label={`role ${m.display_name}`}
                className="rounded border border-hairline bg-ground px-2 py-1 text-xs text-ink"
                value={m.role}
                onChange={(e) =>
                  changeRole.mutate({
                    path: { world_id: worldId, user_id: m.user_id },
                    body: { role: e.target.value as 'editor' | 'viewer' },
                  })
                }
              >
                <option value="editor">editor</option>
                <option value="viewer">viewer</option>
              </select>
            ) : (
              <span className="rounded-full bg-ink/10 px-2 py-0.5 text-xs text-ink-muted">
                {m.role}
              </span>
            )}
            {isOwner && m.role !== 'owner' && (
              <button
                type="button"
                className="ml-auto text-xs text-ink-muted hover:text-danger"
                onClick={() => {
                  if (window.confirm(`Remove ${m.display_name} from this world?`))
                    remove.mutate({ path: { world_id: worldId, user_id: m.user_id } })
                }}
              >
                Remove {m.display_name}
              </button>
            )}
            {!isOwner && me.data?.id === m.user_id && (
              <Button
                variant="danger"
                className="ml-auto"
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm('Leave this world? You will lose access.'))
                    remove.mutate({ path: { world_id: worldId, user_id: m.user_id } })
                }}
              >
                Leave world
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ErrorText>{failed ? errorDetail(failed.error, 'Member update failed') : null}</ErrorText>
    </Card>
  )
}
