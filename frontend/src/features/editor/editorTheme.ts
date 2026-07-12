import { EditorView } from '@codemirror/view'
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
