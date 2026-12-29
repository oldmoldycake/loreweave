/** The token in the /join link someone followed before signing up. */
export function invitationIn(next: string): string | null {
  return /^\/join\/([^/?#]+)$/.exec(next)?.[1] ?? null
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
