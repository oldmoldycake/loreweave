import { useEffect, useState, type ReactNode } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link, useLocation, useNavigate } from 'react-router'
import { acceptInvitationMutation } from '../../api/generated/@tanstack/react-query.gen'
import { previewInvitation } from '../../api/generated/sdk.gen'
import { errorDetail, isNotFound } from '../../api/errors'
import { BrandMark, Button, Card, ErrorText, LinkButton, SkeletonShell } from '../../components/ui'
import { useMe } from '../auth/useAuth'
import { forgetInvitation, keepInvitation, keptInvitation } from './keptInvitation'

// The token isn't in it: the login and sign-up pages know where it's kept.
const NEXT = `?next=${encodeURIComponent('/join')}`

/** Where an invitation link leads. Like a reset link's, its token comes after
 * the '#'. Someone who comes back from logging in has the one that was kept. */
export default function JoinPage() {
  const linked = useLocation().hash.slice(1)
  const [kept] = useState(keptInvitation)
  const token = linked || kept
  useEffect(() => {
    if (linked) keepInvitation(linked)
  }, [linked])

  if (!token)
    return (
      <Message title="Open your invitation link again">
        The last part of the link you were sent is missing here. Open that link again, or copy all
        of it.
      </Message>
    )
  return <Invitation key={token} token={token} />
}

function Invitation({ token }: { token: string }) {
  const navigate = useNavigate()
  const me = useMe()
  const preview = useQuery({
    queryKey: ['previewInvitation', token],
    queryFn: async ({ signal }) => {
      const { data } = await previewInvitation({ body: { token }, signal, throwOnError: true })
      return data
    },
    retry: false,
  })
  const accept = useMutation({
    ...acceptInvitationMutation(),
    onSuccess: (result) => {
      forgetInvitation()
      navigate(`/worlds/${result.world_id}`)
    },
  })
  const invalid = isNotFound(preview.error) || isNotFound(accept.error)
  useEffect(() => {
    if (invalid) forgetInvitation()
  }, [invalid])

  if (preview.isPending) return <SkeletonShell />
  if (invalid)
    return (
      <Message title="This invitation is invalid or has expired">
        Ask the world owner for a fresh link.
      </Message>
    )
  if (!preview.data)
    return (
      <Message title="This invitation couldn't be loaded">
        {errorDetail(preview.error)}. Reload the page to try again.
      </Message>
    )

  return (
    <Page>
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
            onClick={() => accept.mutate({ body: { token } })}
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
          <LinkButton to={`/login${NEXT}`} className="w-full">
            Log in
          </LinkButton>
          <LinkButton to={`/register${NEXT}`} variant="secondary" className="w-full">
            Create an account
          </LinkButton>
        </div>
      )}
    </Page>
  )
}

function Page({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ground px-4">
      <BrandMark />
      <Card className="w-full max-w-md text-center">{children}</Card>
    </div>
  )
}

/** When there's no invitation to show. */
function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Page>
      <h1 className="mb-2 font-display text-xl font-semibold text-ink">{title}</h1>
      <p className="text-sm text-ink-muted">{children}</p>
      <Link className="mt-4 inline-block text-sm text-primary hover:underline" to="/">
        Go to Loreweave
      </Link>
    </Page>
  )
}
