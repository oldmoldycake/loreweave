// Same grammar as the backend parser (app/services/wikilinks.py), including
// the "code spans are not excluded" simplification.
export const WIKILINK_RE = /\[\[([^[\]|]+)(?:\|([^[\]]*))?\]\]/g

const encodeName = (name: string): string =>
  // encodeURIComponent leaves ( ) alone, and bare parens break markdown
  // link destinations — escape them manually.
  encodeURIComponent(name).replace(/\(/g, '%28').replace(/\)/g, '%29')

/** Rewrite [[Name]] / [[Name|display]] into standard markdown links with a
 * wikilink: pseudo-protocol that WikiLinkMarkdown intercepts. */
export function preprocessWikilinks(markdown: string): string {
  return markdown.replace(WIKILINK_RE, (match, target: string, display?: string) => {
    const name = target.trim()
    if (!name) return match
    const text = (display ?? '').trim() || name
    return `[${text}](wikilink:${encodeName(name)})`
  })
}

/** The name inside a wikilink: href, or null for ordinary links. The editor
 * is a raw text box, so a user can type/paste malformed percent-encoding
 * directly (e.g. `[x](wikilink:%zz)`) bypassing the `[[ ]]` UI that always
 * produces well-formed encoding — treat that as "not a wikilink" rather
 * than letting `decodeURIComponent` throw and crash the render. */
export function wikilinkName(href: string): string | null {
  if (!href.startsWith('wikilink:')) return null
  try {
    return decodeURIComponent(href.slice('wikilink:'.length))
  } catch {
    return null
  }
}

/** Case/composition-insensitive key for matching a wikilink's as-typed
 * target against a server-resolved name (the server resolves case-
 * insensitively and reports the target's current canonical name, which can
 * drift from how it was typed in prose). NFC-normalize first so
 * visually-identical names typed with different Unicode composition (e.g.
 * NFC vs. NFD accents from different input sources) still compare equal.
 * Shared by WikiLinkMarkdown's private-query matcher and the public page's
 * resolveLink — fold BOTH sides of any lookup with this. */
export function foldName(name: string): string {
  return name.normalize('NFC').toLowerCase()
}
