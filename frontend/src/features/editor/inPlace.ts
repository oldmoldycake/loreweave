import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { syntaxTree } from '@codemirror/language'
import { Transaction, type Extension, type Range, type SelectionRange } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import type { MarkdownConfig } from '@lezer/markdown'
import { foldName, targetName, WIKILINK_RE } from '../wikilinks/wikilinkText'
import { wikilinkMarkdownExtension } from './editorTheme'

type Tree = ReturnType<typeof syntaxTree>
type SyntaxNode = Tree['topNode']

/** The name in a match of WIKILINK_RE, and which part of the match is shown.
 * Null for what the entity's page doesn't make a link either. */
function readWikilink([markup, target, display = '']: RegExpMatchArray) {
  const name = targetName(target)
  const shown = display.trim() || target.trim()
  // A backslash at the end takes the bracket after it out of the link.
  if (!name || /(^|[^\\])(\\\\)*\\$/.test(shown)) return null
  const from = markup.indexOf(shown, display.trim() ? target.length + 3 : 2)
  return { name, from, to: from + shown.length }
}

// WIKILINK_RE finds all links in a text; this only one that starts at lastIndex.
const LINK_HERE = new RegExp(WIKILINK_RE.source, 'y')

/** Markdown as the entity's page understands it. */
const storyMarkdown: MarkdownConfig = {
  // The page doesn't know these, which come with markdownLanguage.
  remove: ['Subscript', 'Superscript', 'Emoji'],
  parseInline: [
    {
      // Instead of the parser that comes with the node: that one takes all up to
      // the next `]]`, so a link just begun would swallow the one after it.
      name: 'Wikilink',
      parse(cx, next, pos) {
        if (next !== 91 /* [ */) return -1
        LINK_HERE.lastIndex = pos - cx.offset
        const match = LINK_HERE.exec(cx.text)
        if (!match || !readWikilink(match)) return -1
        return cx.addElement(cx.elt('Wikilink', pos, pos + match[0].length))
      },
    },
  ],
}

// Where the entity's page shows brackets as they are, or not at all.
const NOT_LINKED =
  /^(InlineCode|FencedCode|CodeBlock|HTML|Comment|ProcessingInstruction|Image|Autolink|URL|Link(Title|Label|Reference)$|Escape)/

/** The entities that the story links to, each at the start of its first link.
 * Goes by the text, since tables have links too, which the tree doesn't know. */
export function findLinks(tree: Tree, story: string): { name: string; pos: number }[] {
  const found = new Map<string, { name: string; pos: number }>()
  for (const match of story.matchAll(WIKILINK_RE)) {
    const link = readWikilink(match)
    if (!link || found.has(foldName(link.name))) continue
    let node: SyntaxNode | null = tree.resolveInner(match.index, 1)
    while (node && !NOT_LINKED.test(node.name)) node = node.parent
    if (!node) found.set(foldName(link.name), { name: link.name, pos: match.index + link.from })
  }
  return [...found.values()]
}

const look = (name: string) => Decoration.mark({ class: `cm-story-${name}` })
const LOOKS = {
  Emphasis: look('em'),
  StrongEmphasis: look('strong'),
  Strikethrough: look('strike'),
  InlineCode: look('code'),
  Wikilink: look('link'),
  Link: look('web'),
}
// Inclusive, or the dot at its start would end up outside.
const BULLET = Decoration.mark({ class: 'cm-story-bullet', inclusiveStart: true })
const MARK = look('mark')
const HIDDEN = Decoration.replace({})

class Dot extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const dot = document.createElement('span')
    dot.textContent = '•'
    return dot
  }
  // So that a click on it places the cursor.
  ignoreEvent() {
    return false
  }
}
const DOT = Decoration.replace({ widget: new Dot() })

/** Something formatted within a line, or a character with a backslash. */
interface Inline {
  name: string
  look?: Decoration
  from: number
  to: number
  /** Its text; the marks are in front of it and behind it. */
  textFrom: number
  textTo: number
  /** A cursor from here to there shows its marks. */
  nearFrom: number
  nearTo: number
}

interface Line {
  looks: string[]
  /** How many quotes it's in. */
  quotes: number
  /** How many characters its bullet takes, with the spaces around it. */
  indent: number
}

/** The part of the story on the screen as it looks finished, except for the
 * marks where `at` is. */
function dress(view: EditorView, at: readonly SelectionRange[]): DecorationSet {
  const { doc } = view.state
  const { viewport } = view
  const ranges: Range<Decoration>[] = []
  const lines = new Map<number, Line>()
  // Around the place that's being looked at, the outermost first.
  const around: Inline[] = []
  // Up to here, a table or an image stays as typed.
  let typedUntil = 0
  // Up to here, the marks that begin a line have been dealt with.
  let begunUntil = 0

  const isAt = (from: number, to: number) => at.some((r) => r.from <= to && r.to >= from)
  const isAtLine = (pos: number) => isAt(doc.lineAt(pos).from, doc.lineAt(pos).to)
  const isInOneLine = (from: number, to: number) => doc.lineAt(from).to >= to
  const spaceAt = (pos: number) => (/[ \t]/.test(doc.sliceString(pos, pos + 1)) ? 1 : 0)

  const add = (decoration: Decoration, from: number, to: number) => {
    if (from < to) ranges.push(decoration.range(from, to))
  }
  const addMark = (shown: boolean, from: number, to: number) => add(shown ? MARK : HIDDEN, from, to)
  const lineOf = (pos: number) => {
    const { from } = doc.lineAt(pos)
    const line = lines.get(from) ?? { looks: [], quotes: 0, indent: 0 }
    lines.set(from, line)
    return line
  }
  const eachLine = (from: number, to: number, change: (line: Line) => void) => {
    const last = Math.min(to, viewport.to)
    for (let pos = Math.max(from, viewport.from); pos <= last; pos = doc.lineAt(pos).to + 1)
      change(lineOf(pos))
  }

  const begin = (name: string, from: number, to: number, textFrom: number, textTo: number) => {
    const outer = around.at(-1)
    around.push({
      name,
      look: LOOKS[name as keyof typeof LOOKS],
      from,
      to,
      textFrom,
      textTo,
      // Marks with no text between them show together, as in `***both***`.
      nearFrom: outer?.textFrom === from ? outer.nearFrom : from,
      nearTo: outer?.textTo === to ? outer.nearTo : to,
    })
  }
  const endBefore = (pos: number) => {
    while (around.length > 0 && around.at(-1)!.to <= pos) {
      const { look, from, to, textFrom, textTo, nearFrom, nearTo } = around.pop()!
      if (look) add(look, textFrom, textTo)
      const shown =
        isAt(nearFrom, nearTo) ||
        // A plugin can't hide a line break.
        !isInOneLine(from, textFrom) ||
        !isInOneLine(textTo, to)
      addMark(shown, from, textFrom)
      addMark(shown, textTo, to)
    }
  }

  const heading = (node: SyntaxNode, looks: string) => {
    const first = node.firstChild!
    // Not yet: `#` could become a #tag.
    if (!spaceAt(first.to)) return
    lineOf(node.from).looks.push(looks)
    const last = node.lastChild!
    const closing = last.name === 'HeaderMark' && last.from > first.from ? last.from : node.to
    const text = doc.sliceString(first.to, closing)
    const shown = isAtLine(node.from) || !text.trim()
    addMark(shown, node.from, closing - text.trimStart().length)
    if (closing < node.to) addMark(shown, first.to + text.trimEnd().length, node.to)
  }

  const underlinedHeading = (node: SyntaxNode) => {
    const underline = node.lastChild!
    // Not yet: this is how a list below a paragraph begins.
    if (/^-\s*$/.test(doc.sliceString(underline.from, underline.to)) && isAtLine(underline.from))
      return
    eachLine(node.from, doc.lineAt(underline.from).from - 1, ({ looks }) => looks.push('title'))
  }

  const bullet = (mark: SyntaxNode) => {
    const item = mark.parent!
    if (item.parent?.name !== 'BulletList' || item.getChild('Task')) return
    const shown = isAtLine(mark.from)
    const end = mark.to + spaceAt(mark.to)
    // Not yet: `-` could become a line or a number.
    if (shown && end === mark.to) return
    const before = doc.sliceString(doc.lineAt(mark.from).from, mark.from)
    const start = Math.max(begunUntil, mark.from - (before.length - before.trimEnd().length))
    add(BULLET, start, end)
    if (!shown) add(DOT, mark.from, mark.to)
    lineOf(mark.from).indent += end - start
    begunUntil = end
  }

  const link = (node: SyntaxNode) => {
    const marks = node.getChildren('LinkMark')
    // `[note]` or `[a site][ref]`: whether that's a link is written elsewhere.
    if (marks.length < 4) return
    const [, textEnd, addressStart, end] = marks
    const text = doc.sliceString(node.from + 1, textEnd.from)
    if (!text.trim() || !doc.sliceString(addressStart.to, end.from).trim()) return
    begin('Link', node.from, node.to, node.from + 1, textEnd.from)
  }

  const wikilink = ({ from, to }: { from: number; to: number }) => {
    // A link can't be in another: the page makes only the inner one a link.
    for (let i = around.length - 1; i >= 0; i--) if (around[i].name === 'Link') around.splice(i, 1)
    LINK_HERE.lastIndex = 0
    const text = readWikilink(LINK_HERE.exec(doc.sliceString(from, to))!)!
    begin('Wikilink', from, to, from + text.from, from + text.to)
  }

  syntaxTree(view.state).iterate({
    from: viewport.from,
    to: viewport.to,
    enter: (ref) => {
      const { name, from, to } = ref
      endBefore(from)
      switch (name) {
        case 'ATXHeading1':
        case 'ATXHeading2':
          return heading(ref.node, 'title')
        case 'ATXHeading3':
        case 'ATXHeading4':
        case 'ATXHeading5':
        case 'ATXHeading6':
          return heading(ref.node, 'subtitle')
        case 'SetextHeading1':
        case 'SetextHeading2':
          return underlinedHeading(ref.node)
        case 'Blockquote':
          return eachLine(from, to, (line) => void line.quotes++)
        case 'QuoteMark':
          begunUntil = to + spaceAt(to)
          return addMark(isAtLine(from), from, begunUntil)
        case 'ListMark':
          return bullet(ref.node)
        case 'Table':
        case 'FencedCode':
        case 'CodeBlock':
          eachLine(from, to, ({ looks }) => looks.push('code'))
          typedUntil = to
          return
        case 'Image':
        case 'LinkReference':
          typedUntil = Math.max(typedUntil, to)
          return
      }
      if (from < typedUntil) return
      switch (name) {
        case 'Emphasis':
          return begin(name, from, to, from + 1, to - 1)
        case 'StrongEmphasis':
        case 'Strikethrough':
          return begin(name, from, to, from + 2, to - 2)
        case 'Escape':
          return begin(name, from, to, from + 1, to)
        case 'InlineCode':
          return begin(name, from, to, from, to)
        case 'Link':
          return link(ref.node)
        case 'Wikilink':
          return wikilink(ref)
      }
    },
  })
  endBefore(Infinity)

  for (const [from, { looks, quotes, indent }] of lines) {
    const names = [...looks, ...(quotes ? ['quote'] : []), ...(indent ? ['item'] : [])]
    if (names.length === 0) continue
    ranges.push(
      Decoration.line({
        class: names.map((name) => `cm-story-${name}`).join(' '),
        ...((quotes > 0 || indent > 0) && {
          attributes: { style: `--quotes: ${quotes}; --indent: ${indent}` },
        }),
      }).range(from),
    )
  }
  return Decoration.set(ranges, true)
}

// As long as people take between the two clicks of a double click.
const SECOND_CLICK_MS = 300

/** Whether a person did something other than pointing. */
const isFromKeyboard = (transaction: Transaction) => {
  const event = transaction.annotation(Transaction.userEvent)
  return event !== undefined && event !== 'select.pointer' && !event.endsWith('drop')
}

const isSame = (a: readonly SelectionRange[], b: readonly SelectionRange[]) =>
  a.length === b.length && a.every((range, i) => range.eq(b[i]))

/** Where the cursor is, or nowhere while someone does something else. */
function cursor(view: EditorView): readonly SelectionRange[] {
  // Not view.hasFocus, which is also false while another window is in front.
  return view.root.activeElement === view.contentDOM ? view.state.selection.ranges : []
}

const formatting = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    /** Where marks show. */
    at: readonly SelectionRange[]
    /** While a mouse button is down, `at` stands still: marks that appear would
     * move the text under the pointer. After that it waits for a second click. */
    pointing: 'no' | 'down' | 'up' = 'no'
    timer: ReturnType<typeof setTimeout> | undefined
    view: EditorView

    constructor(view: EditorView) {
      this.view = view
      this.at = cursor(view)
      this.decorations = dress(view, this.at)
      // On the document: a button can go down or up anywhere on the page.
      for (const type of POINTING) view.dom.ownerDocument.addEventListener(type, this, true)
    }

    update(update: ViewUpdate) {
      if (update.transactions.some(isFromKeyboard)) this.pointing = 'no'
      const at =
        this.pointing === 'no' ? cursor(this.view) : this.at.map((range) => range.map(update.changes))
      if (
        update.docChanged ||
        update.viewportChanged ||
        !isSame(at, this.at) ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      )
        this.decorations = dress(this.view, at)
      this.at = at
    }

    handleEvent(event: MouseEvent) {
      if (event.type === 'mousedown') {
        clearTimeout(this.timer)
        this.pointing = 'down'
      } else if (this.pointing === 'down' && (event.type !== 'mousemove' || event.buttons === 0)) {
        this.pointing = 'up'
        this.timer = setTimeout(() => {
          this.pointing = 'no'
          if (!isSame(cursor(this.view), this.at)) this.view.dispatch({})
        }, SECOND_CLICK_MS)
      }
    }

    destroy() {
      clearTimeout(this.timer)
      for (const type of POINTING) this.view.dom.ownerDocument.removeEventListener(type, this, true)
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

// The page doesn't hear every mouseup: not after a drag, nor from a menu.
const POINTING = ['mousedown', 'mouseup', 'mousemove', 'dragend'] as const

/** Reads the story as markdown, and shows it finished while it's being written:
 * the marks are only there where the cursor is. `storyTheme` has the looks. */
export const inPlace: Extension = [
  markdown({
    base: markdownLanguage,
    extensions: [wikilinkMarkdownExtension, storyMarkdown],
    completeHTMLTags: false,
  }),
  formatting,
]
