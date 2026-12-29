import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconKey, IconShieldCheck, IconShieldMinus, IconShieldPlus, IconUserX } from '@tabler/icons-react'
import {
  createResetLinkMutation,
  deleteUserMutation,
  getAuthConfigOptions,
  listUsersOptions,
  listUsersQueryKey,
  listWorldsQueryKey,
  updateUserMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { AdminUserOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import CopyLink from '../../components/CopyLink'
import {
  Card,
  Chip,
  ConfirmDialog,
  Dialog,
  ErrorText,
  IconButton,
  Input,
  Label,
  SectionRule,
  SkeletonRows,
  useToast,
} from '../../components/ui'

const worldCount = (n: number) => `${n} ${n === 1 ? 'world' : 'worlds'}`

export default function AccountsSection({ myId }: { myId: string }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const users = useQuery(listUsersOptions())
  const config = useQuery(getAuthConfigOptions())
  // The account a dialog is open for, and which dialog.
  const [target, setTarget] = useState<AdminUserOut | null>(null)
  const [action, setAction] = useState<'link' | 'admin' | 'delete' | null>(null)
  const [typed, setTyped] = useState('')
  const name = target?.display_name ?? ''

  const done = (message: string) => {
    void queryClient.invalidateQueries({ queryKey: listUsersQueryKey() })
    toast.success(message)
    setAction(null)
  }
  const resetLink = useMutation(createResetLinkMutation())
  const changeAdmin = useMutation({
    ...updateUserMutation(),
    onSuccess: (_data, { body }) =>
      done(body.is_admin ? `${name} is now an admin` : `${name} is no longer an admin`),
  })
  const remove = useMutation({
    ...deleteUserMutation(),
    onSuccess: () => {
      // Their worlds are the admin's now.
      void queryClient.invalidateQueries({ queryKey: listWorldsQueryKey() })
      done(`${name}'s account was deleted`)
    },
  })
  const start = (user: AdminUserOut, next: 'link' | 'admin' | 'delete') => {
    setTarget(user)
    setAction(next)
    setTyped('')
    resetLink.reset()
    changeAdmin.reset()
    remove.reset()
  }
  const onOpenChange = (open: boolean) => {
    if (!open) setAction(null)
  }
  const path = { user_id: target?.id ?? '' }

  return (
    <section className="space-y-3" aria-label="accounts">
      <SectionRule>Accounts</SectionRule>
      <Card>
        {users.isPending && <SkeletonRows count={3} />}
        <ErrorText>
          {users.isError ? errorDetail(users.error, 'Could not load the accounts') : null}
        </ErrorText>
        <ul className="space-y-2">
          {(users.data ?? []).map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-ink">{u.display_name}</span>
              <span className="text-xs text-ink-faint">{u.email}</span>
              {u.is_admin && (
                <Chip>
                  <IconShieldCheck size={12} aria-hidden className="inline" /> admin
                </Chip>
              )}
              {!u.has_password && <Chip>{config.data?.oidc.provider_name ?? 'SSO'} only</Chip>}
              <span className="text-xs text-ink-faint">
                owns {worldCount(u.owned_world_count)} · joined{' '}
                {new Date(u.created_at).toLocaleDateString()}
              </span>
              {u.id === myId ? (
                <span className="ml-auto text-xs text-ink-faint">you</span>
              ) : (
                <span className="ml-auto flex gap-1">
                  {config.data?.password_auth && (
                    <IconButton
                      size="sm"
                      label={`Password reset link for ${u.display_name}`}
                      icon={IconKey}
                      onClick={() => {
                        start(u, 'link')
                        resetLink.mutate({ path: { user_id: u.id } })
                      }}
                    />
                  )}
                  <IconButton
                    size="sm"
                    label={u.is_admin ? `Remove ${u.display_name} as admin` : `Make ${u.display_name} an admin`}
                    icon={u.is_admin ? IconShieldMinus : IconShieldPlus}
                    onClick={() => start(u, 'admin')}
                  />
                  <IconButton
                    size="sm"
                    label={`Delete ${u.display_name}'s account`}
                    icon={IconUserX}
                    variant="ghost-danger"
                    onClick={() => start(u, 'delete')}
                  />
                </span>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Dialog
        open={action === 'link'}
        onOpenChange={onOpenChange}
        title={`Password reset link for ${name}`}
      >
        <div className="space-y-3 text-sm text-ink-muted">
          {resetLink.isPending && <SkeletonRows count={1} />}
          {resetLink.data && <CopyLink label="reset link" url={resetLink.data.url} />}
          <ErrorText>
            {resetLink.isError ? errorDetail(resetLink.error, 'Could not make a link') : null}
          </ErrorText>
          <p>
            Send it to {name} and nobody else: whoever opens it can choose the account's new
            password. It works once, for an hour, and is only shown now.
          </p>
          {target && !target.has_password && (
            <p>They have no password yet, so this gives them a second way to sign in.</p>
          )}
        </div>
      </Dialog>

      <ConfirmDialog
        open={action === 'admin'}
        onOpenChange={onOpenChange}
        title={target?.is_admin ? `Remove ${name} as admin?` : `Make ${name} an admin?`}
        description={
          target?.is_admin
            ? 'They keep their account and their worlds, but can no longer open this page.'
            : 'They will be able to do everything on this page: make reset links for any account, delete accounts, and choose admins, you included.'
        }
        confirmLabel={target?.is_admin ? 'Remove admin' : 'Make admin'}
        danger
        busy={changeAdmin.isPending}
        onConfirm={() => target && changeAdmin.mutate({ path, body: { is_admin: !target.is_admin } })}
      >
        <ErrorText>
          {changeAdmin.isError ? errorDetail(changeAdmin.error, 'Could not change it') : null}
        </ErrorText>
      </ConfirmDialog>

      <ConfirmDialog
        open={action === 'delete'}
        onOpenChange={onOpenChange}
        title={`Delete ${name}'s account?`}
        description={[
          target?.owned_world_count
            ? `You become the owner of ${worldCount(target.owned_world_count)} of theirs, to hand on or delete.`
            : '',
          'What they added to other worlds stays. The account will be gone for good.',
        ]
          .join(' ')
          .trim()}
        confirmLabel="Delete account"
        danger
        busy={remove.isPending}
        confirmDisabled={typed.trim().toLowerCase() !== target?.email}
        onConfirm={() => remove.mutate({ path })}
      >
        <Label htmlFor="confirm-email">Type “{target?.email}” to confirm</Label>
        <Input
          id="confirm-email"
          autoComplete="off"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <ErrorText>
          {remove.isError ? errorDetail(remove.error, 'Could not delete the account') : null}
        </ErrorText>
      </ConfirmDialog>
    </section>
  )
}
