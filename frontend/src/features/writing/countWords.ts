/** How many words a story has, without its marks as far as that's cheap. */
export function countWords(markdown: string): number {
  return markdown
    .replace(/\[\[([^[\]|]*)(?:\|([^[\]]*))?\]\]/g, (_, name, shown) => shown || name)
    .replace(/\]\([^()\s]*\)/g, ']') // where a link leads
    .replace(/^[ \t]*\d+[.)]\s/gm, '') // the numbers of a list
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length
}
