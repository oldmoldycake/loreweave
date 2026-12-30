import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react'
import { autocompletion, type CompletionContext } from '@codemirror/autocomplete'
import { history, historyKeymap, standardKeymap } from '@codemirror/commands'
import { ensureSyntaxTree } from '@codemirror/language'
import { Annotation, EditorSelection, EditorState, Transaction } from '@codemirror/state'
import { EditorView, keymap, placeholder, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { diffWordsWithSpace } from 'diff'
import { storyTheme } from './editorTheme'
import { findLinks, inPlace } from './inPlace'
import { makeWikilinkSource, type NameSearch } from './wikilinkCompletion'

type Links = { name: string; top: number }[]

/** Marks a text that the page gave the editor, as opposed to typing. */
const fromOutside = Annotation.define<boolean>()

/** Where the story is written. It's stored as markdown, exactly as typed, and
 * shows its formatting in place. Heavy, so only load it with `lazy()` pages. */
export default function StoryEditor({
  ref,
  value,
  onChange,
  search,
  onLinks,
  margins,
}: {
  ref?: Ref<{ focus: () => void }>
  /** An editor is made for one text, which may change, as after a save. To show
   * another one, mount a new editor: unmount this one or give it another `key`.
   * Or undo would bring the former text's words into the new one. */
  value: string
  onChange: (next: string) => void
  /** Finds the entities that `[[` offers. */
  search: NameSearch
  /** The entities the story links to, each with the place of its first link, in
   * px from the editor's top. Called again when any of that changes. */
  onLinks?: (links: Links) => void
  /** How close the cursor may come to where the page is cut off, in px. More
   * where something lies on the page, like a bar. */
  margins?: { top: number; bottom: number }
}) {
  const container = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView>(null)
  const props = useRef({ onChange, search, onLinks, margins })
  props.current = { onChange, search, onLinks, margins }
  // The text of the editor, as the page knows it or is about to.
  const text = useRef(value)
  // What onChange got and `value` hasn't been yet, oldest first.
  const told = useRef<string[]>([])

  // Mount once; the editor owns its text afterwards. Before the browser paints,
  // so that the page never shows without its story.
  useLayoutEffect(() => {
    const view = new EditorView({
      parent: container.current!,
      state: EditorState.create({
        doc: text.current,
        extensions: [
          history(),
          // Not defaultKeymap: its other keys are for code. Ctrl+I, pressed for
          // italics, would select the paragraph, and the next letter replace it.
          // Ctrl+U does the same with a former selection, so it does nothing.
          keymap.of([{ key: 'Mod-u', run: () => true }, ...standardKeymap, ...historyKeymap]),
          // Nor may the browser format it: the story is what its markdown says.
          EditorView.domEventHandlers({
            beforeinput: ({ inputType }) => inputType.startsWith('format'),
          }),
          inPlace,
          autocompletion({
            override: [completeLink((query) => props.current.search(query))],
            icons: false,
          }),
          placeholder('Start writing. Type [[ to link another entity.'),
          EditorView.lineWrapping,
          EditorView.scrollMargins.of(() => props.current.margins ?? null),
          EditorView.contentAttributes.of({ 'aria-label': 'Story', spellcheck: 'true' }),
          EditorView.updateListener.of(({ docChanged, state, transactions }) => {
            if (!docChanged || transactions.some((t) => t.annotation(fromOutside))) return
            const lineBreak = text.current.includes('\r\n') ? '\r\n' : '\n'
            text.current = state.doc.sliceString(0, undefined, lineBreak)
            told.current.push(text.current)
            props.current.onChange(text.current)
          }),
          linkPlaces((links) => props.current.onLinks?.(links)),
          storyTheme,
        ],
      }),
    })
    viewRef.current = view
    return () => view.destroy()
  }, [])

  useImperativeHandle(ref, () => ({ focus: () => viewRef.current!.focus() }), [])

  // In the same commit as the new value, so that no letter comes in between.
  useLayoutEffect(() => {
    // The first one, as the same text can be on its way twice. If React skipped
    // the renders in between, the second one stays here until a newer text is
    // back, and a text from outside that equals it would be taken for a late one.
    // That's rare, and better than losing what someone types.
    const isLate = told.current.indexOf(value)
    if (isLate >= 0) told.current.splice(0, isLate + 1)
    else if (value !== text.current) {
      told.current = []
      text.current = value
      replaceText(viewRef.current!, value)
    }
  }, [value])

  return (
    <div
      ref={container}
      className="font-prose text-[20px] leading-[1.72] text-ink max-[701px]:text-[18px]"
    />
  )
}

/** Offers names after `[[`. In a link that's closed already, a name replaces the
 * one that's there and leaves the rest of the link alone. */
function completeLink(search: NameSearch) {
  const source = makeWikilinkSource(search)
  return async (context: CompletionContext) => {
    const { state, pos } = context
    const found = await source(context)
    const after = /^([^[\]|]*)(\]\]|\|[^[\]]*\]\])/.exec(
      state.sliceDoc(pos, state.doc.lineAt(pos).to),
    )
    if (!found || !after) return found
    const to = pos + after[1].length
    // The names bring brackets that close the link, except in front of a `|`.
    if (after[2] === ']]') return { ...found, to: to + 2 }
    return { ...found, to, options: found.options.map(({ label }) => ({ label })) }
  }
}

/** Changes only what is different, so that the cursor stays in its place, and
 * keeps it out of the history: undo is for what the person did. */
function replaceText(view: EditorView, next: string) {
  const { doc, selection } = view.state
  const changes = differences(doc.toString(), next.replace(/\r\n?/g, '\n'))
  const move = (pos: number) => {
    let moved = pos
    for (const { from, to, insert } of changes) {
      if (from > pos) break
      if (to >= pos) return moved - pos + from + Math.min(pos - from, insert.length)
      moved += insert.length - (to - from)
    }
    return moved
  }
  view.dispatch({
    changes,
    selection: EditorSelection.create(
      selection.ranges.map(({ anchor, head }) => EditorSelection.range(move(anchor), move(head))),
      selection.mainIndex,
    ),
    annotations: [fromOutside.of(true), Transaction.addToHistory.of(false)],
  })
}

// Two long texts with nothing in common take the most time to compare.
const COMPARE_MS = 100

/** What turns one text into the other. */
function differences(before: string, after: string) {
  const pieces = diffWordsWithSpace(before, after, { timeout: COMPARE_MS })
  if (!pieces) return [{ from: 0, to: before.length, insert: after }]
  const changes: { from: number; to: number; insert: string }[] = []
  let pos = 0
  for (const { value, added, removed } of pieces) {
    if (added || removed) {
      const last = changes.at(-1)
      // One word for another is one change, so that a cursor in it stays there.
      const change = last?.to === pos ? last : { from: pos, to: pos, insert: '' }
      if (change !== last) changes.push(change)
      if (added) change.insert += value
      else change.to += value.length
    }
    if (!added) pos += value.length
  }
  return changes
}

/** Tells which entities the story links to, and where. */
function linkPlaces(tell: (links: Links) => void) {
  // A frame has 16 ms, and the page needs some of that too.
  const PARSE_MS = 8
  return ViewPlugin.define((view) => {
    let links: ReturnType<typeof findLinks> | undefined
    let told: Links = []
    let frame = 0

    function look() {
      frame = 0
      if (!links) {
        const { state } = view
        const tree = ensureSyntaxTree(state, state.doc.length, PARSE_MS)
        if (!tree) return lookSoon()
        links = findLinks(tree, state.doc.toString())
      }
      const editorTop = view.dom.getBoundingClientRect().top
      const places = links.map(({ name, pos }) => ({
        name,
        top: Math.round(topOf(view, pos) - editorTop),
      }))
      const isSame =
        places.length === told.length &&
        places.every(({ name, top }, i) => name === told[i].name && top === told[i].top)
      if (isSame) return
      told = places
      tell(places)
    }
    // In a frame of its own: whoever listens may change the editor.
    function lookSoon() {
      frame ||= requestAnimationFrame(look)
    }

    lookSoon()
    return {
      update(update: ViewUpdate) {
        if (update.docChanged) links = undefined
        // Any update can move a link, also one that only shows or hides marks.
        lookSoon()
      },
      destroy: () => cancelAnimationFrame(frame),
    }
  })
}

/** On the screen, also for text that is too far away to be rendered. */
function topOf(view: EditorView, pos: number): number {
  const { from, to } = view.viewport
  const rendered = pos >= from && pos <= to ? view.coordsAtPos(pos, 1) : null
  return rendered?.top ?? view.documentTop + view.lineBlockAt(pos).top
}
