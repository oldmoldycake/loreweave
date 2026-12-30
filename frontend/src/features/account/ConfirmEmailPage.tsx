import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router'
import { confirmEmailMutation } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { BrandMark, Button, Card, ErrorText, LinkButton, SkeletonShell } from '../../components/ui'
import { useMe } from '../auth/useAuth'

/** Where the link leads that confirms a new email address. Like a reset
 * link's, its token comes after the '#'. Unlike that one, it only works for
 * whoever is logged in to the account. */
export default function ConfirmEmailPage() {
  const token = useLocation().hash.slice(1)
  const queryClient = useQueryClient()
  const me = useMe()
  const confirm = useMutation({
    ...confirmEmailMutation(),
    onSuccess: () => queryClient.invalidateQueries(),
  })

  if (me.isPending) return <SkeletonShell />

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ground px-4">
      <BrandMark />
      <Card className="mt-6 w-full max-w-sm">
        <h1 className="mb-4 font-display text-xl font-semibold text-ink">
          Confirm your new email
        </h1>
        {confirm.isSuccess ? (
          <div role="status" className="space-y-4 text-sm text-ink-muted">
            <p>
              Done. From now on you log in with{' '}
              <span className="font-medium text-ink">{confirm.data.email}</span>.
            </p>
            <LinkButton to="/" className="w-full">
              Go to your worlds
            </LinkButton>
          </div>
        ) : !token ? (
          <p className="text-sm text-ink-muted">
            This link is incomplete. Copy all of it from the email.
          </p>
        ) : me.isSuccess ? (
          <div className="space-y-4 text-sm text-ink-muted">
            <p>
              Your account uses <span className="font-medium text-ink">{me.data.email}</span>.
              Confirm to use the address this link was sent to instead.
            </p>
            <ErrorText>{confirm.isError ? errorDetail(confirm.error) : null}</ErrorText>
            <Button
              className="w-full"
              disabled={confirm.isPending}
              onClick={() => confirm.mutate({ body: { token } })}
            >
              {confirm.isPending ? 'Saving…' : 'Confirm'}
            </Button>
          </div>
        ) : (
          <div className="space-y-4 text-sm text-ink-muted">
            <p>Log in to your account first, with the email address it has had until now.</p>
            <LinkButton
              to={`/login?next=${encodeURIComponent(`/confirm-email#${token}`)}`}
              className="w-full"
            >
              Log in
            </LinkButton>
          </div>
        )}
      </Card>
    </div>
  )
}
