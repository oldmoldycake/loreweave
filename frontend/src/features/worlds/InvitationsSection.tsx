import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createInvitationMutation,
  listInvitationsOptions,
  listInvitationsQueryKey,
  revokeInvitationMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { InvitationCreated } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText, Input, Label } from '../../components/ui'

export default function InvitationsSection({ worldId }: { worldId: string }) {
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'editor' | 'viewer'>('editor')
  const [created, setCreated] = useState<InvitationCreated | null>(null)
  const [copied, setCopied] = useState(false)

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
    },
  })
  const revoke = useMutation({ ...revokeInvitationMutation(), onSuccess: invalidate })

  return (
    <Card>
      <h2 className="mb-3 font-display font-medium text-ink">Invitations</h2>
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
          <select
            id="invite-role"
            className="rounded border border-hairline bg-ground px-2 py-2 text-sm text-ink"
            value={role}
            onChange={(e) => setRole(e.target.value as 'editor' | 'viewer')}
          >
            <option value="editor">editor</option>
            <option value="viewer">viewer</option>
          </select>
        </div>
        <Button type="submit" disabled={create.isPending || !email.trim()}>
          Create invitation
        </Button>
      </form>
      <ErrorText>
        {create.isError ? errorDetail(create.error, 'Could not create invitation') : null}
      </ErrorText>
      {created && (
        <div className="mt-3 rounded border border-primary/40 bg-primary/10 p-3">
          <p className="text-xs font-semibold tracking-wide text-primary uppercase">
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
        </div>
      )}
      {invitations.isError && (
        <ErrorText>{errorDetail(invitations.error, 'Could not load invitations')}</ErrorText>
      )}
      {invitations.isPending && <p className="text-sm text-ink-faint">Loading…</p>}
      {invitations.isSuccess && invitations.data.length === 0 && (
        <p className="text-sm text-ink-muted">No invitations yet — invite someone above.</p>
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
              <button
                type="button"
                className="ml-auto text-xs text-ink-muted hover:text-danger"
                disabled={revoke.isPending}
                onClick={() =>
                  revoke.mutate({
                    path: { world_id: worldId, invitation_id: inv.id },
                  })
                }
              >
                Revoke {inv.email}
              </button>
            </li>
          )
        })}
      </ul>
      <ErrorText>
        {revoke.isError ? errorDetail(revoke.error, 'Could not revoke invitation') : null}
      </ErrorText>
    </Card>
  )
}
