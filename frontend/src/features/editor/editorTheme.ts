import { EditorView } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { Tag, tags } from '@lezer/highlight'
import type { InlineContext, MarkdownConfig } from '@lezer/markdown'
import type { Extension } from '@codemirror/state'

/** CodeMirror theme drawn entirely from the Loom CSS variables, so ONE
 * extension serves light and dark (the vars flip; CodeMirror just reads
 * them). Keep every color here a var()/color-mix expression. */
export const loomEditorTheme: Extension = EditorView.theme({
  '&': {
    backgroundColor: 'var(--color-ground)',
    color: 'var(--color-ink)',
    fontFamily: 'var(--font-mono)',
  },
  // The container owns the focus affordance now (focus-within ring, mirroring
  // Input/Textarea), so drop CodeMirror's default dotted focus outline.
  '&.cm-focused': { outline: 'none' },
  '.cm-content': { caretColor: 'var(--color-primary)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-primary)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
    { backgroundColor: 'color-mix(in oklab, var(--color-primary) 25%, transparent)' },
  '.cm-activeLine': {
    backgroundColor: 'color-mix(in oklab, var(--color-ink) 5%, transparent)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--color-surface)',
    color: 'var(--color-ink-faint)',
    border: 'none',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--color-surface)',
    border: '1px solid var(--color-hairline)',
    color: 'var(--color-ink)',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    backgroundColor: 'var(--color-primary)',
    color: 'var(--color-on-accent)',
  },
})

/** Highlight tag for `[[wikilinks]]`. The stock markdown parser has no wikilink
 * concept — it mis-parses `[[X]]` as a reference-style link, so its text lands
 * under `tags.link`, indistinguishable from a real `[text](url)`. We give the
 * span its own node + tag (below) and style THAT tag so wikilinks read
 * differently from ordinary links. */
export const wikilinkTag = Tag.define()

/** Markdown parser extension: claim `[[...]]` as a single `Wikilink` node,
 * ahead of the built-in Link parser, so it carries {@link wikilinkTag}. Char
 * codes: `[` = 91, `]` = 93. */
export const wikilinkMarkdownExtension: MarkdownConfig = {
  defineNodes: [{ name: 'Wikilink', style: wikilinkTag }],
  parseInline: [
    {
      name: 'Wikilink',
      before: 'Link',
      parse(cx: InlineContext, next: number, pos: number): number {
        if (next !== 91 || cx.char(pos + 1) !== 91) return -1
        for (let i = pos + 2; i < cx.end; i++) {
          if (cx.char(i) === 93 && cx.char(i + 1) === 93) {
            return cx.addElement(cx.elt('Wikilink', pos, i + 2))
          }
        }
        return -1
      },
    },
  ],
}

/** Markdown HighlightStyle wired entirely to Loom CSS-var tokens — the same
 * bridge idea as {@link loomEditorTheme}: every value is a `var()` reference,
 * so ONE style follows theme switches (light/dark) live. No literal colors. */
export const loomHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--color-primary-strong)', fontWeight: '600' },
  { tag: tags.strong, color: 'var(--color-ink)', fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.link, color: 'var(--color-primary)', textDecoration: 'underline' },
  { tag: tags.url, color: 'var(--color-primary)' },
  { tag: tags.monospace, color: 'var(--color-ink-muted)' },
  // Wikilinks share the link hue but read heavier and undecorated, echoing the
  // rendered `font-medium text-primary` treatment (WikiLinkMarkdown.tsx).
  { tag: wikilinkTag, color: 'var(--color-primary)', fontWeight: '600' },
])

export const loomHighlighting: Extension = syntaxHighlighting(loomHighlightStyle)
