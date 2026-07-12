import { useMutation, useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import {
  acceptInvitationRouteMutation,
  previewInvitationOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText } from '../../components/ui'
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
    return (
      <p className="px-4 py-10 text-center text-sm text-stone-400">Loading…</p>
    )

  return (
    <div className="flex min-h-screen items-center justify-center bg-stone-50 px-4">
      <Card className="w-full max-w-md text-center">
        {preview.isError ? (
          <>
            <h1 className="mb-2 text-xl font-semibold text-stone-900">
              This invitation is invalid or has expired
            </h1>
            <p className="text-sm text-stone-500">
              Ask the world owner for a fresh link.
            </p>
            <Link
              className="mt-4 inline-block text-sm text-indigo-600 hover:underline"
              to="/"
            >
              Go to Loreweave
            </Link>
          </>
        ) : (
          <>
            <h1 className="mb-2 text-xl font-semibold text-stone-900">
              {preview.data.inviter_display_name} invited you
            </h1>
            <p className="text-sm text-stone-600">
              Join the world{' '}
              <span className="font-medium">{preview.data.world_name}</span> as{' '}
              <span className="font-medium">{preview.data.role}</span>.
            </p>
            <p className="mt-1 text-xs text-stone-400">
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
                <p className="text-stone-500">Log in or sign up to accept:</p>
                <Link
                  className="block w-full rounded-md bg-indigo-600 px-3.5 py-2 font-medium text-white hover:bg-indigo-500"
                  to={`/login${nextParam}`}
                >
                  Log in
                </Link>
                <Link
                  className="block w-full rounded-md border border-stone-300 px-3.5 py-2 font-medium text-stone-700 hover:bg-stone-100"
                  to={`/register${nextParam}`}
                >
                  Create an account
                </Link>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  )
}
