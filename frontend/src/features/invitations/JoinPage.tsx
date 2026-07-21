import { useMutation, useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import {
  acceptInvitationRouteMutation,
  previewInvitationOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { BrandMark, Button, Card, ErrorText, LinkButton, SkeletonShell } from '../../components/ui'
import { useMe } from '../auth/useAuth'

export default function JoinPage() {
  const { token } = useParams()
  const navigate = useNavigate()
  const me = useMe()
  const preview = useQuery({
    ...previewInvitationOptions({ path: { token: token! } }),
    retry: false,
  })
  const accept = useMutation({
    ...acceptInvitationRouteMutation(),
    onSuccess: (result) => navigate(`/worlds/${result.world_id}`),
  })
  const nextParam = `?next=${encodeURIComponent(`/join/${token}`)}`

  if (preview.isPending)
    return <SkeletonShell />

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ground px-4">
      <BrandMark />
      <Card className="w-full max-w-md text-center">
        {preview.isError ? (
          <>
            <h1 className="mb-2 font-display text-xl font-semibold text-ink">
              This invitation is invalid or has expired
            </h1>
            <p className="text-sm text-ink-muted">
              Ask the world owner for a fresh link.
            </p>
            <Link
              className="mt-4 inline-block text-sm text-primary hover:underline"
              to="/"
            >
              Go to Loreweave
            </Link>
          </>
        ) : (
          <>
            <h1 className="mb-2 font-display text-xl font-semibold text-ink">
              {preview.data.inviter_display_name} invited you
            </h1>
            <p className="text-sm text-ink-muted">
              Join the world{' '}
              <span className="font-medium">{preview.data.world_name}</span> as{' '}
              <span className="font-medium">{preview.data.role}</span>.
            </p>
            <p className="mt-1 text-xs text-ink-faint">
              Sent to {preview.data.email_hint} — any account can accept this
              link.
            </p>
            {me.isPending ? null : me.isSuccess ? (
              <div className="mt-5">
                <Button
                  className="w-full"
                  disabled={accept.isPending}
                  onClick={() => accept.mutate({ path: { token: token! } })}
                >
                  {accept.isPending
                    ? 'Joining…'
                    : `Accept invitation as ${me.data.display_name}`}
                </Button>
                <ErrorText>
                  {accept.isError
                    ? errorDetail(accept.error, 'Could not accept the invitation')
                    : null}
                </ErrorText>
              </div>
            ) : (
              <div className="mt-5 space-y-2 text-sm">
                <p className="text-ink-muted">Log in or sign up to accept:</p>
                <LinkButton to={`/login${nextParam}`} className="w-full">
                  Log in
                </LinkButton>
                <LinkButton to={`/register${nextParam}`} variant="secondary" className="w-full">
                  Create an account
                </LinkButton>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  )
}
