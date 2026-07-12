import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from '@codemirror/autocomplete'

/** The `[[query` fragment ending at the cursor, if the cursor sits inside an
 * unclosed wiki-link target. Null outside links, before 2 typed chars, after
 * a `|` (the display part is free text), or once the link is closed. */
export function wikilinkQuery(
  textBefore: string,
): { from: number; query: string } | null {
  const open = textBefore.lastIndexOf('[[')
  if (open === -1) return null
  const fragment = textBefore.slice(open + 2)
  if (fragment.includes(']]') || fragment.includes('|') || fragment.includes('[')) {
    return null
  }
  if (fragment.trim().length < 2) return null
  return { from: open + 2, query: fragment }
}

export type NameSearch = (query: string) => Promise<string[]>

/** CodeMirror completion source. Names come from the world search endpoint;
 * applying replaces the partial and closes the link: `Name]]`. */
export function makeWikilinkSource(search: NameSearch) {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const line = context.state.doc.lineAt(context.pos)
    const textBefore = line.text.slice(0, context.pos - line.from)
    const hit = wikilinkQuery(textBefore)
    if (!hit) return null
    const names = await search(hit.query.trim())
    if (names.length === 0) return null
    const options: Completion[] = names.map((name) => ({
      label: name,
      apply: `${name}]]`,
    }))
    return { from: line.from + hit.from, options, filter: false }
  }
}
