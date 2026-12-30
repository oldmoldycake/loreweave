import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'

/** The story in place (inPlace.ts): a page of a book, not a text field. Its size
 * and lettering come from around it. Every color is one of the app's, which change
 * by themselves with the mood, and by day and night. */
export const storyTheme: Extension = EditorView.theme({
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'visible', fontFamily: 'inherit', lineHeight: 'inherit' },
  '.cm-content': {
    minHeight: '30vh',
    padding: '0',
    caretColor: 'var(--color-primary)',
    // By default a space at the end of a line starts the next one.
    whiteSpace: 'pre-wrap',
  },
  '.cm-line': { padding: '0' },
  // Links and marks would be too faint on the color of a selection.
  '.cm-content ::selection': { color: 'var(--color-ink)' },
  '.cm-placeholder': { color: 'var(--color-ink-muted)' },

  '.cm-story-mark': { color: 'var(--color-ink-muted)' },
  '.cm-story-strong': { fontWeight: '700' },
  '.cm-story-em': { fontStyle: 'italic' },
  '.cm-story-strike': { textDecoration: 'line-through' },
  '.cm-story-code': { fontFamily: 'var(--font-mono)', fontSize: '0.85em' },
  '.cm-story-link': {
    color: 'var(--color-primary)',
    fontWeight: '600',
    textDecoration: 'underline dashed 1px',
    textUnderlineOffset: '4px',
  },
  '.cm-story-web': {
    color: 'var(--color-primary)',
    textDecoration: 'underline 1px',
    textUnderlineOffset: '4px',
  },
  '.cm-story-title, .cm-story-subtitle': {
    fontFamily: 'var(--font-title)',
    fontWeight: 'var(--title-weight)',
    lineHeight: '1.15',
  },
  '.cm-story-title': { fontSize: 'calc(32px * var(--title-scale))' },
  '.cm-story-subtitle': { fontSize: 'calc(26px * var(--title-scale))' },
  // These faces have one weight, and the browser would fake the others.
  ':is(.cm-story-title, .cm-story-subtitle) :is(.cm-story-strong, .cm-story-link)': {
    fontWeight: 'inherit',
  },
  // A line beside each quote that this one is in.
  '.cm-story-quote': {
    background:
      'repeating-linear-gradient(to right, var(--color-hairline) 0 3px, transparent 3px 22px) no-repeat 0 0 / calc(var(--quotes) * 22px) 100%',
  },
  // Text that goes on below a bullet starts where the text beside it does.
  '.cm-story-quote, .cm-story-item': {
    paddingLeft: 'calc(var(--quotes) * 22px + var(--indent) * 0.4em)',
    textIndent: 'calc(var(--indent) * -0.4em)',
  },
  '.cm-story-bullet': {
    display: 'inline-block',
    minWidth: 'calc(var(--indent) * 0.4em)',
    textAlign: 'right',
    textIndent: '0',
  },

  '.cm-tooltip': {
    backgroundColor: 'var(--color-surface)',
    border: '1px solid var(--color-hairline)',
    borderRadius: '4px',
    color: 'var(--color-ink)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    padding: '6px',
    maxHeight: '300px',
    fontFamily: 'var(--font-sans)',
    fontSize: '16px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    padding: '10px 14px',
    borderRadius: '4px',
    lineHeight: '1.5',
  },
  // Also while the next names are on their way, which CodeMirror shows in gray.
  '.cm-tooltip-autocomplete ul li[aria-selected], .cm-tooltip-autocomplete-disabled ul li[aria-selected]':
    { backgroundColor: 'var(--color-primary)', color: 'var(--color-on-accent)' },
})
