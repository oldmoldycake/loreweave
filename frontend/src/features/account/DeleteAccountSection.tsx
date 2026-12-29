import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import {
  deleteAccountMutation,
  listWorldsOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  ConfirmDialog,
  ErrorText,
  Input,
  Label,
  SectionRule,
} from '../../components/ui'
import { PasswordField } from '../auth/PasswordField'

/** The server refuses while the account owns worlds, since deleting those
 * would take other members' work with them; so this lists them instead. */
export default function DeleteAccountSection({
  email,
  usesPassword,
}: {
  email: string
  usesPassword: boolean
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const [typed, setTyped] = useState('')
  const worlds = useQuery(listWorldsOptions())
  const owned = (worlds.data ?? []).filter((w) => w.role === 'owner')
  const remove = useMutation({
    ...deleteAccountMutation(),
    onSuccess: () => {
      queryClient.clear()
      navigate('/login')
    },
  })

  return (
    <section className="space-y-3" aria-label="delete account">
      <SectionRule>Delete account</SectionRule>
      <Card className="space-y-3">
        <p className="text-sm text-ink-muted">
          Deletes your account and takes you out of every world you joined. What you wrote and
          uploaded there stays. This can't be undone.
        </p>
        <ErrorText>
          {worlds.isError ? errorDetail(worlds.error, 'Could not load your worlds') : null}
        </ErrorText>
        {owned.length > 0 ? (
          <div className="text-sm text-ink">
            <p>
              First make another member the owner of your worlds, or delete them, in their settings:
            </p>
            <ul className="mt-1 list-disc pl-5">
              {owned.map((w) => (
                <li key={w.id}>
                  <Link className="text-primary hover:underline" to={`/worlds/${w.id}/settings`}>
                    {w.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <Button
            variant="danger"
            disabled={!worlds.isSuccess}
            onClick={() => setConfirming(true)}
          >
            Delete my account
          </Button>
        )}
      </Card>
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open)
          setTyped('')
          remove.reset()
        }}
        title="Delete your account?"
        description="It will be gone for good."
        confirmLabel="Delete account"
        danger
        busy={remove.isPending}
        confirmDisabled={usesPassword ? !typed : typed.trim().toLowerCase() !== email}
        onConfirm={() => remove.mutate({ body: { password: usesPassword ? typed : null } })}
      >
        {usesPassword ? (
          <PasswordField
            id="confirm-password"
            label="Your password"
            value={typed}
            onChange={setTyped}
          />
        ) : (
          <>
            <Label htmlFor="confirm-email">Type “{email}” to confirm</Label>
            <Input
              id="confirm-email"
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </>
        )}
        <ErrorText>{remove.isError ? errorDetail(remove.error) : null}</ErrorText>
      </ConfirmDialog>
    </section>
  )
}
