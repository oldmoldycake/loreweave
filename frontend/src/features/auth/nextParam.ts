import { useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { keepInvitation, keptInvitation } from '../invitations/keptInvitation'

/** The token of the invitation that `next` leads to. The join page keeps it
 * and passes on only its own address; older addresses have it in them. */
export function invitationIn(next: string): string | null {
  if (next === '/join') return keptInvitation()
  return /^\/join[/#]([^/?#]+)$/.exec(next)?.[1] ?? null
}

/** Only same-app relative paths survive — no absolute URLs, no
 * protocol-relative '//host', and no backslash ('\'), which browsers
 * normalize to '/' for special schemes so '/\host' can behave like
 * '//host'. Mirrors the backend's post_login_next / _safe_next_path rule. */
export function safeNext(raw: string | null): string {
  return raw && raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\')
    ? raw
    : '/'
}

/** Where to go after logging in or signing up, and the token of the invitation
 * there, if it's one. `next` never has the token in it, so it can go into an
 * address. */
export function useNext(): { next: string; invitation: string | null } {
  const [searchParams] = useSearchParams()
  const next = safeNext(searchParams.get('next'))
  const invitation = invitationIn(next)
  useEffect(() => {
    if (invitation) keepInvitation(invitation)
  }, [invitation])
  return { next: invitation ? '/join' : next, invitation }
}
