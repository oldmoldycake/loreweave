import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { IconCrown, IconUserX } from '@tabler/icons-react'
import {
  getWorldQueryKey,
  listInvitationsQueryKey,
  listMembersOptions,
  listMembersQueryKey,
  listWorldsQueryKey,
  removeMemberMutation,
  transferWorldMutation,
  updateMemberRoleMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { MemberOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  Chip,
  ConfirmDialog,
  ErrorText,
  IconButton,
  SectionRule,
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
  const [promoting, setPromoting] = useState<MemberOut | null>(null)
  const [leaving, setLeaving] = useState(false)
  const members = useQuery(listMembersOptions({ path: { world_id: worldId } }))
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listMembersQueryKey({ path: { world_id: worldId } }),
    })
  // Changing or removing a member withdraws invitations they could come back with.
  const invalidateInvitations = () =>
    queryClient.invalidateQueries({
      queryKey: listInvitationsQueryKey({ path: { world_id: worldId } }),
    })
  const changeRole = useMutation({
    ...updateMemberRoleMutation(),
    onSuccess: () => {
      invalidate()
      invalidateInvitations()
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
      invalidateInvitations()
      toast.success('Member removed')
      setRemoving(null)
    },
  })
  const transfer = useMutation({
    ...transferWorldMutation(),
    onSuccess: (world) => {
      // The caller is an editor now, so the page drops the owner's controls.
      queryClient.setQueryData(getWorldQueryKey({ path: { world_id: worldId } }), world)
      void queryClient.invalidateQueries({ queryKey: listWorldsQueryKey() })
      invalidate()
      toast.success(`${promoting?.display_name} is now the owner`)
      setPromoting(null)
    },
  })
  const removeError = (
    <ErrorText>
      {remove.isError ? errorDetail(remove.error, 'Member update failed') : null}
    </ErrorText>
  )

  return (
    <section className="space-y-3" aria-label="members">
      <SectionRule>Members</SectionRule>
      {members.isError && (
        <ErrorText>{errorDetail(members.error, 'Could not load members')}</ErrorText>
      )}
      <Card>
        {members.isPending && <SkeletonRows count={2} />}
        <ul className="space-y-2">
          {(members.data ?? []).map((m) => (
            <li key={m.user_id} className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-ink">{m.display_name}</span>
              <span className="text-xs text-ink-faint">{m.email}</span>
              {m.role === 'owner' ? (
                <Chip>
                  <IconCrown size={12} aria-hidden className="inline" /> owner
                </Chip>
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
                <Chip>{m.role}</Chip>
              )}
              {isOwner && m.role !== 'owner' && (
                <span className="ml-auto flex gap-1">
                  <IconButton
                    size="sm"
                    label={`Make ${m.display_name} the owner`}
                    icon={IconCrown}
                    onClick={() => setPromoting(m)}
                  />
                  <IconButton
                    size="sm"
                    label={`Remove ${m.display_name}`}
                    icon={IconUserX}
                    variant="ghost-danger"
                    onClick={() => setRemoving(m)}
                  />
                </span>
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
        <ErrorText>
          {changeRole.isError ? errorDetail(changeRole.error, 'Member update failed') : null}
        </ErrorText>
      </Card>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (open) return
          setRemoving(null)
          remove.reset()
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
      >
        {removeError}
      </ConfirmDialog>
      <ConfirmDialog
        open={promoting !== null}
        onOpenChange={(open) => {
          if (open) return
          setPromoting(null)
          transfer.reset()
        }}
        title={`Make ${promoting?.display_name ?? ''} the owner?`}
        description="They will decide who is in this world, whether it's public, and whether to delete it. You become an editor, and only they can make you the owner again."
        confirmLabel="Make owner"
        danger
        busy={transfer.isPending}
        onConfirm={() =>
          promoting &&
          transfer.mutate({ path: { world_id: worldId }, body: { user_id: promoting.user_id } })
        }
      >
        <ErrorText>
          {transfer.isError ? errorDetail(transfer.error, 'Could not change the owner') : null}
        </ErrorText>
      </ConfirmDialog>
      <ConfirmDialog
        open={leaving}
        onOpenChange={(open) => {
          setLeaving(open)
          remove.reset()
        }}
        title="Leave this world?"
        description="You will lose access."
        confirmLabel="Leave"
        danger
        busy={remove.isPending}
        onConfirm={() => {
          if (me.data) remove.mutate({ path: { world_id: worldId, user_id: me.data.id } })
        }}
      >
        {removeError}
      </ConfirmDialog>
    </section>
  )
}
