import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { inPlace } from './inPlace'

let view: EditorView

function open(doc: string) {
  view = new EditorView({ state: EditorState.create({ doc, extensions: inPlace }), parent: document.body })
}

/** What someone reads on the page, line by line. */
const shown = () =>
  [...view.contentDOM.querySelectorAll('.cm-line')].map((line) => line.textContent).join('\n')

/** The words that have a look, with the names of it. */
const looks = () =>
  [...view.contentDOM.querySelectorAll('[class*=cm-story-]')].map((element) => [
    element.textContent,
    element.className.replaceAll('cm-line', '').replaceAll('cm-story-', '').trim(),
  ])

/** Puts the cursor at `|`, or selects from the first to the second. */
function put(marked: string) {
  const [before, ...rest] = marked.split('|')
  open([before, ...rest].join(''))
  view.focus()
  view.dispatch({
    selection: { anchor: before.length, head: before.length + (rest.length > 1 ? rest[0].length : 0) },
  })
}

afterEach(() => {
  vi.useRealTimers()
  view.destroy()
})

describe('inPlace, away from the cursor', () => {
  it.each([
    ['**bold** *soft* ~~gone~~', 'bold soft gone'],
    ['__bold__ _soft_', 'bold soft'],
    ['## The siege', 'The siege'],
    ['## The siege ##', 'The siege'],
    ['[[Mira]] [[Mira|the keeper]]', 'Mira the keeper'],
    ['[[ Mira ]] [[Mira|]] [[Mira| the keeper ]]', 'Mira Mira the keeper'],
    ['[a site](https://example.com)', 'a site'],
    ['[a site](https://example.com "Its title")', 'a site'],
    ['> quoted\n> twice\n> > and again', 'quoted\ntwice\nand again'],
    ['- one\n* two\n+ three\n  - four', '• one\n• two\n• three\n  • four'],
    ['\\*as is\\*', '*as is*'],
  ])('shows %j as %j', (markdown, page) => {
    open(markdown)
    expect(shown()).toBe(page)
  })

  it.each([
    ['***both***', 'both'],
    ['**bold *both***', 'bold both'],
    ['**[a site](https://example.com)** and *[[Mira|her]]*', 'a site and her'],
    ['[**a** site](https://example.com)', 'a site'],
    ['## On [[Mira]] and *others*', 'On Mira and others'],
    ['> - **one**\n> - two', '• one\n• two'],
    ['- > quoted', '• quoted'],
    ['**one\ntwo**', 'one\ntwo'],
    ['**\\*starred\\***', '*starred*'],
    // Only the inner one is a link: they can't hold each other.
    ['[to [[Mira]] here](https://example.com)', '[to Mira here](https://example.com)'],
    // Not part of the link that isn't finished yet.
    ['He met [[Mi and [[Tom]]', 'He met [[Mi and Tom'],
    ['[[[Mira]]]', '[Mira]'],
  ])('works out what is inside what: %j', (markdown, page) => {
    open(markdown)
    expect(shown()).toBe(page)
  })

  it.each([
    '| Name | Age |\n|---|---|\n| **Mira** | [[Tom]] |',
    '![The *siege*](https://example.com/siege.png)',
    '```\n**not bold**\n```',
    '    **not bold**',
    'Some `**code**`',
    '1. one\n2. two',
    '- [ ] to do\n- [x] done',
    'Before\n\n---\n\nAfter',
    '<b>bold</b>',
    '<https://example.com> and https://example.com',
    'The siege\n===',
    '[site]: https://example.com',
    '[a site][site] and [note]',
    '[](https://example.com)',
    '[[]] and [[Mira',
    '**not closed',
    '2 * 3 * 4',
    '#tag',
    '#',
    'H~2~O and 2^10^ :smile:',
  ])('leaves %j as typed', (markdown) => {
    open(markdown)
    expect(shown()).toBe(markdown)
  })

  it('gives the words their looks', () => {
    open(
      '**bold** *soft* ~~gone~~\n[[Mira]]\n[a site](https://example.com)\n# One\n### Three\nTwo\n---\n> quoted',
    )
    expect(looks()).toEqual([
      ['bold', 'strong'],
      ['soft', 'em'],
      ['gone', 'strike'],
      ['Mira', 'link'],
      ['a site', 'web'],
      ['One', 'title'],
      ['Three', 'subtitle'],
      ['Two', 'title'],
      ['quoted', 'quote'],
    ])
  })

  it('puts the dot into the space that a bullet takes', () => {
    open('- one')
    expect(looks()).toEqual([
      ['• one', 'item'],
      ['• ', 'bullet'],
    ])
  })

  it('shows no marks for a cursor that left with the focus', async () => {
    put('**bo|ld**')
    expect(shown()).toBe('**bold**')
    view.contentDOM.blur()
    await vi.waitFor(() => expect(shown()).toBe('bold'))
    view.focus()
    await vi.waitFor(() => expect(shown()).toBe('**bold**'))
  })
})

describe('inPlace, at the cursor', () => {
  it.each([
    ['**bo|ld** *soft*', '**bold** soft'],
    ['|**bold** *soft*', '**bold** soft'],
    ['**bold**| *soft*', '**bold** soft'],
    ['**bold** |*soft*', 'bold *soft*'],
    ['[[Mi|ra]] [[Tom]]', '[[Mira]] Tom'],
    ['[a si|te](https://example.com)', '[a site](https://example.com)'],
    ['## The| siege\n## The truce', '## The siege\nThe truce'],
    ['|## The *siege*', '## The siege'],
    ['> quo|ted\n> twice', '> quoted\ntwice'],
    ['- on|e\n- two', '- one\n• two'],
    ['\\*as| is\\*', '*as is*'],
    ['\\*|as is\\*', '\\*as is*'],
  ])('shows the marks of what it touches: %j', (marked, page) => {
    put(marked)
    expect(shown()).toBe(page)
  })

  it.each([
    // Marks next to each other belong together, or the edge would look wrong.
    ['|***both***', '***both***'],
    ['***both***|', '***both***'],
    ['**bold *both***|', '**bold *both***'],
    ['|**bold *both***', '**bold both**'],
    ['**bo|ld *both***', '**bold both**'],
    ['[**a** site](https://example.com)|', '[a site](https://example.com)'],
    ['|[**a** site](https://example.com)', '[**a** site](https://example.com)'],
    ['> - **on|e**\n> - two', '> - **one**\n• two'],
  ])('works out what is inside what: %j', (marked, page) => {
    put(marked)
    expect(shown()).toBe(page)
  })

  it('shows all marks in a longer selection, as they are copied', () => {
    const doc = '# One\n\n**bold** [[Mira]]\n\n> quoted\n\n- item\n\n*after*'
    open(doc)
    view.focus()
    view.dispatch({ selection: { anchor: 2, head: doc.length - 9 } })
    expect(shown()).toBe('# One\n\n**bold** [[Mira]]\n\n> quoted\n\n- item\n\nafter')
  })

  it('waits with a heading until it is one', () => {
    put('Things:\n-|')
    // One key later it's a list, and the line above was never a heading.
    expect(looks()).toEqual([])
    view.dispatch({ selection: { anchor: 0 } })
    expect(looks()).toEqual([['Things:', 'title']])
  })
})

describe('inPlace, while a mouse button is down', () => {
  const press = () => document.dispatchEvent(new MouseEvent('mousedown'))
  const letGo = () => document.dispatchEvent(new MouseEvent('mouseup'))
  const point = (anchor: number, head = anchor) =>
    view.dispatch({ selection: { anchor, head }, userEvent: 'select.pointer' })

  it('moves nothing until it is let go, and a second click could have come', () => {
    vi.useFakeTimers()
    put('|*one* **two** three')
    expect(shown()).toBe('*one* two three')
    press()
    point(9)
    point(9, 14)
    expect(shown()).toBe('*one* two three')
    letGo()
    expect(shown()).toBe('*one* two three')
    vi.runAllTimers()
    expect(shown()).toBe('one **two** three')
  })

  it('stays put through a double click', () => {
    vi.useFakeTimers()
    put('|one **two** three')
    press()
    point(8)
    letGo()
    vi.advanceTimersByTime(150)
    press()
    point(6, 9)
    vi.advanceTimersByTime(2000)
    expect(shown()).toBe('one two three')
    letGo()
    vi.runAllTimers()
    expect(shown()).toBe('one **two** three')
  })

  it('goes on at once when someone types after a click', () => {
    vi.useFakeTimers()
    put('|one **two** three')
    press()
    point(8)
    letGo()
    view.dispatch({ changes: { from: 8, insert: 'x' }, userEvent: 'input.type' })
    expect(shown()).toBe('one **twxo** three')
  })

  it('notices when the button was let go elsewhere', () => {
    vi.useFakeTimers()
    put('|one **two** three')
    press()
    point(8)
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1 }))
    vi.runAllTimers()
    expect(shown()).toBe('one two three')
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 0 }))
    vi.runAllTimers()
    expect(shown()).toBe('one **two** three')
  })
})
