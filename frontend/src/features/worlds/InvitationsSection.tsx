import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconMailPlus, IconX } from '@tabler/icons-react'
import {
  createInvitationMutation,
  listInvitationsOptions,
  listInvitationsQueryKey,
  revokeInvitationMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { InvitationCreated } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Callout,
  Card,
  EmptyState,
  ErrorText,
  IconButton,
  Input,
  Label,
  SectionRule,
  Select,
  SkeletonRows,
  useToast,
} from '../../components/ui'

export default function InvitationsSection({ worldId }: { worldId: string }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'editor' | 'viewer'>('editor')
  const [created, setCreated] = useState<InvitationCreated | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])

  const invitations = useQuery(listInvitationsOptions({ path: { world_id: worldId } }))
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listInvitationsQueryKey({ path: { world_id: worldId } }),
    })
  const create = useMutation({
    ...createInvitationMutation(),
    onSuccess: (result) => {
      setCreated(result)
      setCopied(false)
      setEmail('')
      invalidate()
      toast.success('Invitation created')
    },
  })
  const revoke = useMutation({
    ...revokeInvitationMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Invitation revoked')
    },
  })

  return (
    <section className="space-y-3" aria-label="invitations">
      <SectionRule>Invitations</SectionRule>
      {invitations.isError && (
        <ErrorText>{errorDetail(invitations.error, 'Could not load invitations')}</ErrorText>
      )}
      <Card>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (email.trim())
              create.mutate({
                path: { world_id: worldId },
                body: { email: email.trim(), role },
              })
          }}
        >
          <div className="grow">
            <Label htmlFor="invite-email">Invite by email</Label>
            <Input
              id="invite-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="invite-role">Role</Label>
            <div className="w-32">
              <Select
                id="invite-role"
                items={[
                  { value: 'editor', label: 'editor' },
                  { value: 'viewer', label: 'viewer' },
                ]}
                value={role}
                onValueChange={(v) => setRole(v as 'editor' | 'viewer')}
              />
            </div>
          </div>
          <Button type="submit" disabled={create.isPending || !email.trim()}>
            Create invitation
          </Button>
        </form>
        <ErrorText>
          {create.isError ? errorDetail(create.error, 'Could not create invitation') : null}
        </ErrorText>
        {created && (
          <Callout className="mt-3">
            <p className="font-display text-xs font-semibold tracking-wide text-primary uppercase">
              Invitation link — shown only once
            </p>
            <div className="mt-1 flex gap-2">
              <Input
                readOnly
                aria-label="join link"
                value={created.join_url}
                onFocus={(e) => e.target.select()}
              />
              <Button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(created.join_url)
                    setCopied(true)
                    toast.success('Link copied')
                  } catch {
                    // select-to-copy via the focused input remains available
                  }
                }}
              >
                {copied ? 'Copied' : 'Copy link'}
              </Button>
            </div>
            <p className="mt-1 text-xs text-primary">
              {created.email_sent
                ? `An email invitation was also sent to ${created.email}.`
                : 'Email delivery is not configured — share this link yourself.'}
            </p>
          </Callout>
        )}
        {invitations.isPending && <SkeletonRows count={2} />}
        {invitations.isSuccess && invitations.data.length === 0 && (
          <EmptyState icon={IconMailPlus} className="mt-4">
            No invitations yet — invite someone above.
          </EmptyState>
        )}
        <ul className="mt-4 space-y-1">
          {(invitations.data ?? []).map((inv) => {
            const expired = new Date(inv.expires_at).getTime() < Date.now()
            return (
              <li
                key={inv.id}
                data-expired={expired ? 'true' : undefined}
                className={`flex items-center gap-2 text-sm text-ink-muted ${expired ? 'opacity-50' : ''}`}
              >
                <span>{inv.email}</span>
                <span className="text-xs text-ink-faint">
                  {inv.role} · {expired ? 'expired' : 'expires'}{' '}
                  {new Date(inv.expires_at).toLocaleDateString()}
                </span>
                <IconButton
                  size="sm"
                  label={`Revoke ${inv.email}`}
                  icon={IconX}
                  variant="ghost-danger"
                  className="ml-auto"
                  disabled={revoke.isPending}
                  onClick={() =>
                    revoke.mutate({
                      path: { world_id: worldId, invitation_id: inv.id },
                    })
                  }
                />
              </li>
            )
          })}
        </ul>
        <ErrorText>
          {revoke.isError ? errorDetail(revoke.error, 'Could not revoke invitation') : null}
        </ErrorText>
      </Card>
    </section>
  )
}
