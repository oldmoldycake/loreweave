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

/** The name inside a wikilink: href, or null for ordinary links. */
export function wikilinkName(href: string): string | null {
  if (!href.startsWith('wikilink:')) return null
  return decodeURIComponent(href.slice('wikilink:'.length))
}
