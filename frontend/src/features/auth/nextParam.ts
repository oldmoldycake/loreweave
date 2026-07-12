/** Only same-app relative paths survive — no absolute URLs, no
 * protocol-relative '//host'. Mirrors the backend's post_login_next rule. */
export function safeNext(raw: string | null): string {
  return raw && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/'
}
