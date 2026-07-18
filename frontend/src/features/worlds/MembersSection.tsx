import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { IconCrown, IconUserX } from '@tabler/icons-react'
import {
  listMembersOptions,
  listMembersQueryKey,
  removeMemberMutation,
  updateMemberRoleMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { MemberOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  ConfirmDialog,
  ErrorText,
  IconButton,
  Select,
  SkeletonRows,
  useToast,
} from '../../components/ui'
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
  const toast = useToast()
  const me = useMe()
  const [removing, setRemoving] = useState<MemberOut | null>(null)
  const [leaving, setLeaving] = useState(false)
  const members = useQuery(listMembersOptions({ path: { world_id: worldId } }))
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listMembersQueryKey({ path: { world_id: worldId } }),
    })
  const changeRole = useMutation({
    ...updateMemberRoleMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Role updated')
    },
  })
  const remove = useMutation({
    ...removeMemberMutation(),
    onSuccess: (_data, variables) => {
      if (variables.path.user_id === me.data?.id) {
        // Leaving the world: local caches are all world-scoped garbage now.
        // Toast first — the provider lives in AppLayout and survives the navigate.
        toast.success('You left the world')
        queryClient.clear()
        navigate('/')
        return
      }
      invalidate()
      toast.success('Member removed')
      setRemoving(null)
    },
  })
  const failed = [changeRole, remove].find((m) => m.isError)

  return (
    <Card>
      <h2 className="mb-3 font-display font-medium text-ink">Members</h2>
      {members.isError && (
        <ErrorText>{errorDetail(members.error, 'Could not load members')}</ErrorText>
      )}
      {members.isPending && <SkeletonRows count={2} />}
      <ul className="space-y-2">
        {(members.data ?? []).map((m) => (
          <li key={m.user_id} className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-ink">{m.display_name}</span>
            <span className="text-xs text-ink-faint">{m.email}</span>
            {m.role === 'owner' ? (
              <span className="rounded-full bg-note-wash px-2 py-0.5 text-xs font-medium text-note-ink">
                <IconCrown size={12} aria-hidden className="inline" /> owner
              </span>
            ) : isOwner ? (
              <Select
                size="sm"
                aria-label={`role ${m.display_name}`}
                items={[
                  { value: 'editor', label: 'editor' },
                  { value: 'viewer', label: 'viewer' },
                ]}
                value={m.role}
                onValueChange={(v) =>
                  changeRole.mutate({
                    path: { world_id: worldId, user_id: m.user_id },
                    body: { role: v as 'editor' | 'viewer' },
                  })
                }
              />
            ) : (
              <span className="rounded-full bg-ink/10 px-2 py-0.5 text-xs text-ink-muted">
                {m.role}
              </span>
            )}
            {isOwner && m.role !== 'owner' && (
              <IconButton
                size="sm"
                label={`Remove ${m.display_name}`}
                icon={IconUserX}
                variant="ghost-danger"
                className="ml-auto"
                onClick={() => setRemoving(m)}
              />
            )}
            {!isOwner && me.data?.id === m.user_id && (
              <Button
                variant="danger"
                className="ml-auto"
                disabled={remove.isPending}
                onClick={() => setLeaving(true)}
              >
                Leave world
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ErrorText>{failed ? errorDetail(failed.error, 'Member update failed') : null}</ErrorText>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
        title={`Remove ${removing?.display_name ?? ''}?`}
        description="They will lose access to this world."
        confirmLabel="Remove"
        danger
        busy={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate({ path: { world_id: worldId, user_id: removing.user_id } })
        }
      />
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title="Leave this world?"
        description="You will lose access."
        confirmLabel="Leave"
        danger
        busy={remove.isPending}
        onConfirm={() => {
          if (me.data) remove.mutate({ path: { world_id: worldId, user_id: me.data.id } })
        }}
      />
    </Card>
  )
}
