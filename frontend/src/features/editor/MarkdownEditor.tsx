import { useEffect, useRef } from 'react'
import { autocompletion } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import {
  loomEditorTheme,
  loomHighlighting,
  wikilinkMarkdownExtension,
} from './editorTheme'
import { makeWikilinkSource, type NameSearch } from './wikilinkCompletion'

export default function MarkdownEditor({
  value,
  onChange,
  search,
  ariaLabel = 'markdown editor',
}: {
  value: string
  onChange: (next: string) => void
  /** `[[` autocomplete backend (min 2 chars enforced by the source). */
  search: NameSearch
  ariaLabel?: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const searchRef = useRef(search)
  searchRef.current = search

  // Mount once; the editor owns its document afterwards (callbacks go
  // through refs so this effect never needs to re-run).
  useEffect(() => {
    if (!containerRef.current) return
    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        markdown({ extensions: wikilinkMarkdownExtension }),
        loomHighlighting,
        autocompletion({
          override: [makeWikilinkSource((q) => searchRef.current(q))],
        }),
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString())
        }),
        EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
        loomEditorTheme,
      ],
    })
    const view = new EditorView({ state, parent: containerRef.current })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // value/ariaLabel are intentionally initial-only here; external value
    // resets are handled by the sync effect below.
  }, [])

  // External resets (the edit form loading its entity) replace the doc.
  useEffect(() => {
    const view = viewRef.current
    if (view && value !== view.state.doc.toString()) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
      })
    }
  }, [value])

  return (
    <div
      ref={containerRef}
      className="rounded border border-hairline bg-ground font-mono text-sm focus-within:border-primary focus-within:ring-1 focus-within:ring-primary [&_.cm-editor]:min-h-40 [&_.cm-editor]:p-1"
    />
  )
}
