/** The token of an invitation, while whoever opened it logs in or signs up. The
 * addresses of those pages, and the one that starts an SSO login, are sent to
 * the server and can end up in logs, so they only say `next=/join`. It's kept
 * for this tab, until it's used or turns out to be invalid. */
const STORAGE_KEY = 'loreweave.invitation'

export function keepInvitation(token: string): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, token)
  } catch {
    // storage blocked: the link has to be opened again after logging in
  }
}

export function keptInvitation(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function forgetInvitation(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // storage blocked: then there's nothing in it
  }
}
