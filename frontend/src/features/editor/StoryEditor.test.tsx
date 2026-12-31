import { createRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { redo, undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import WikiLinkMarkdown from '../wikilinks/WikiLinkMarkdown'
import StoryEditor from './StoryEditor'

type Links = { name: string; top: number }[]

const content = () => screen.getByLabelText('Story')
const editor = () => EditorView.findFromDOM(content())!
const text = () => editor().state.doc.toString()

/** Types at the cursor, like a person: one letter at a time. */
function type(letters: string) {
  for (const letter of letters) {
    const { head } = editor().state.selection.main
    editor().dispatch({
      changes: { from: head, insert: letter },
      selection: { anchor: head + 1 },
      userEvent: 'input.type',
    })
  }
}

function eraseLetter() {
  const { head } = editor().state.selection.main
  editor().dispatch({ changes: { from: head - 1, to: head }, userEvent: 'delete.backward' })
}

const press = (key: string, keyCode: number, modifiers = {}) =>
  fireEvent.keyDown(content(), { key, keyCode, ...modifiers })

const cursorAt = (anchor: number, head = anchor) =>
  editor().dispatch({ selection: { anchor, head } })

function setup(value: string) {
  const onChange = vi.fn<(next: string) => void>()
  const onLinks = vi.fn<(links: Links) => void>()
  const search = vi.fn(async () => ['Mira', 'Mirabel'])
  const story = (next: string) => (
    <StoryEditor value={next} onChange={onChange} search={search} onLinks={onLinks} />
  )
  const { rerender, unmount } = render(story(value))
  return { onChange, onLinks, search, unmount, give: (next: string) => rerender(story(next)) }
}

const frames = async (count = 3) => {
  for (let i = 0; i < count; i++) await new Promise((done) => requestAnimationFrame(done))
}

describe('StoryEditor', () => {
  it('is a labeled page to write on, with spelling checked', () => {
    setup('')
    expect(content()).toHaveAttribute('role', 'textbox')
    expect(content()).toHaveAttribute('spellcheck', 'true')
    expect(content()).toHaveTextContent('Start writing. Type [[ to link another entity.')
  })

  it('shows the story finished, and passes on the exact markdown', () => {
    const { onChange } = setup('## The siege\n\n**Nineteen** days with [[Mira|her]].')
    expect(content().textContent).toBe('The siegeNineteen days with her.')
    expect(onChange).not.toHaveBeenCalled()
    cursorAt(text().length)
    type(' *so')
    expect(onChange.mock.calls.map(([next]) => next)).toEqual([
      '## The siege\n\n**Nineteen** days with [[Mira|her]]. ',
      '## The siege\n\n**Nineteen** days with [[Mira|her]]. *',
      '## The siege\n\n**Nineteen** days with [[Mira|her]]. *s',
      '## The siege\n\n**Nineteen** days with [[Mira|her]]. *so',
    ])
  })

  it('keeps the line endings the story came with', () => {
    const { onChange } = setup('one\r\ntwo')
    expect(onChange).not.toHaveBeenCalled()
    cursorAt(text().length)
    type('!')
    expect(onChange).toHaveBeenLastCalledWith('one\r\ntwo!')
  })

  it('completes a link with [[', async () => {
    const { search } = setup('')
    editor().focus()
    type('[[Mi')
    const option = await screen.findByRole('option', { name: 'Mira' })
    expect(search).toHaveBeenCalledWith('Mi')
    fireEvent.mouseDown(option)
    expect(text()).toBe('[[Mira]]')
  })

  it.each([
    ['[[Mi|ra]] left', '[[Mirabel]]| left'],
    ['[[Mi|ra|the keeper]] left', '[[Mirabel||the keeper]] left'],
    ['[[Mi| left [[Tom]]', '[[Mirabel]]| left [[Tom]]'],
  ])('changes only the name in a link: %j', async (before, after) => {
    const at = before.indexOf('|')
    setup(before.slice(0, at - 1) + before.slice(at + 1))
    editor().focus()
    cursorAt(at - 1)
    type(before[at - 1])
    fireEvent.mouseDown(await screen.findByRole('option', { name: 'Mirabel' }))
    expect(text()).toBe(after.replace('|', ''))
    expect(editor().state.selection.main.head).toBe(after.indexOf('|'))
  })

  it('takes the focus when the page gives it, with the cursor where it was', () => {
    const story = createRef<{ focus: () => void }>()
    render(<StoryEditor ref={story} value="one two" onChange={vi.fn()} search={vi.fn()} />)
    cursorAt(3)
    expect(content()).not.toHaveFocus()
    story.current!.focus()
    expect(content()).toHaveFocus()
    expect(editor().state.selection.main.head).toBe(3)
  })

  it('scrolls the cursor out from under what lies on the page', () => {
    render(<StoryEditor value="" onChange={vi.fn()} search={vi.fn()} margins={{ top: 90, bottom: 40 }} />)
    const margins = editor().state.facet(EditorView.scrollMargins).map((of) => of(editor()))
    expect(margins).toContainEqual({ top: 90, bottom: 40 })
  })

  it('leaves Tab and Ctrl+S to the page', () => {
    setup('- one')
    editor().focus()
    cursorAt(5)
    // fireEvent is false for a key that something in the editor took.
    expect(fireEvent.keyDown(content(), { key: 'Tab', keyCode: 9 })).toBe(true)
    expect(fireEvent.keyDown(content(), { key: 'Tab', keyCode: 9, shiftKey: true })).toBe(true)
    expect(fireEvent.keyDown(content(), { key: 's', keyCode: 83, ctrlKey: true })).toBe(true)
    expect(fireEvent.keyDown(content(), { key: 's', keyCode: 83, metaKey: true })).toBe(true)
    expect(text()).toBe('- one')
  })
})

describe('StoryEditor, its keys', () => {
  it.each([
    ['Ctrl+I', 'i', 73, { ctrlKey: true }],
    ['Ctrl+B', 'b', 66, { ctrlKey: true }],
    ['Ctrl+U', 'u', 85, { ctrlKey: true }],
    ['Ctrl+/', '/', 191, { ctrlKey: true }],
    ['Alt+Up', 'ArrowUp', 38, { altKey: true }],
    ['Shift+Alt+Down', 'ArrowDown', 40, { altKey: true, shiftKey: true }],
    ['Ctrl+Shift+K', 'K', 75, { ctrlKey: true, shiftKey: true }],
  ])('leaves text and selection alone on %s', (_, key, keyCode, modifiers) => {
    const story = 'She kept the *gate*.\n\nThe siege went on.\n\nNineteen days.'
    setup(story)
    editor().focus()
    cursorAt(0, story.length)
    cursorAt(26, 31)
    press(key, keyCode, modifiers)
    expect(text()).toBe(story)
    expect(editor().state.selection.main).toMatchObject({ anchor: 26, head: 31 })
  })

  it('lets no browser format the story by itself', () => {
    setup('The siege')
    for (const inputType of ['formatBold', 'formatItalic', 'formatUnderline'])
      expect(
        fireEvent(
          content(),
          new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true }),
        ),
      ).toBe(false)
  })

  it('goes on with a list on Enter, and ends it on a second one', () => {
    setup('- one')
    editor().focus()
    cursorAt(5)
    press('Enter', 13)
    expect(text()).toBe('- one\n- ')
    type('two')
    press('Enter', 13)
    press('Enter', 13)
    expect(text()).not.toMatch(/- $/)
  })

  it('undoes and redoes', () => {
    setup('')
    editor().focus()
    type('The siege')
    press('z', 90, { ctrlKey: true })
    expect(text()).toBe('')
    press('y', 89, { ctrlKey: true })
    expect(text()).toBe('The siege')
  })

  it('closes the names after [[ on Escape, and nothing else', async () => {
    setup('')
    editor().focus()
    type('[[Mi')
    await screen.findByRole('option', { name: 'Mira' })
    press('Escape', 27)
    await waitFor(() => expect(screen.queryByRole('option')).not.toBeInTheDocument())
    expect(text()).toBe('[[Mi')
  })
})

describe('StoryEditor, given another text', () => {
  it('takes over what comes from outside, without passing it on', () => {
    const { give, onChange } = setup('')
    give('Hello')
    expect(text()).toBe('Hello')
    give('Something else')
    expect(text()).toBe('Something else')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('never lets a late render take back newer typing', () => {
    const { give } = setup('a')
    cursorAt(1)
    type('bcd')
    give('ab')
    expect(text()).toBe('abcd')
    give('abcd')
    expect(text()).toBe('abcd')
    type('e')
    give('abcde')
    // Back to an earlier text, but this time the page itself wants it.
    give('ab')
    expect(text()).toBe('ab')
  })

  it('knows late renders of a text that was typed twice', () => {
    const { give } = setup('He ')
    cursorAt(3)
    type('w')
    eraseLetter()
    type('w')
    give('He w')
    give('He ')
    give('He w')
    type('as')
    expect(text()).toBe('He was')
  })

  it('knows them also when typing goes on in between', () => {
    const { give } = setup('He ')
    cursorAt(3)
    type('w')
    eraseLetter()
    type('w')
    give('He w')
    type('a')
    give('He ')
    give('He w')
    type('s')
    give('He wa')
    give('He was')
    expect(text()).toBe('He was')
    expect(editor().state.selection.main.head).toBe(6)
    // All of them are back now, so this one is from outside.
    give('He w')
    expect(text()).toBe('He w')
  })

  it('keeps up with a page that stores every letter', () => {
    function Page() {
      const [value, setValue] = useState('')
      return <StoryEditor value={value} onChange={setValue} search={async () => []} />
    }
    render(<Page />)
    type('The siege')
    expect(text()).toBe('The siege')
    expect(editor().state.selection.main.head).toBe(9)
  })

  it.each([
    ['Mira  \n\nkept the |gate.  \n', 'Mira\n\nkept the |gate.\n'],
    ['Mira  \n\nkept the |gate.\n\n', 'Mira\n\nkept the |gate.'],
    ['kept the gate.  |', 'kept the gate.|'],
    ['Mira |kept the gate.', 'Old Mira |kept the gate.'],
  ])('leaves the cursor where it was: %j', (before, after) => {
    const { give } = setup(before.replace('|', ''))
    cursorAt(before.indexOf('|'))
    give(after.replace('|', ''))
    expect(text()).toBe(after.replace('|', ''))
    expect(editor().state.selection.main.head).toBe(after.indexOf('|'))
  })

  it("can't undo what it started with", () => {
    const { give } = setup('')
    give('Once')
    undo(editor())
    expect(text()).toBe('Once')
    cursorAt(4)
    type('!')
    give('Once!')
    give('Once, twice!')
    undo(editor())
    expect(text()).toBe('Once, twice')
    undo(editor())
    expect(text()).toBe('Once, twice')
    redo(editor())
    expect(text()).toBe('Once, twice!')
  })
})

describe('StoryEditor, telling about links', () => {
  const names = (onLinks: { mock: { calls: [Links][] } }) =>
    onLinks.mock.calls.at(-1)?.[0].map((link) => link.name)

  it('names each once, where it comes first', async () => {
    const { onLinks } = setup('[[Port  Amber]] and [[Mira|her]].\n\n[[mira]] in [[Port Amber]]')
    // Never during an update of the editor, nor of React.
    expect(onLinks).not.toHaveBeenCalled()
    await waitFor(() => expect(names(onLinks)).toEqual(['Port Amber', 'Mira']))
    expect(onLinks.mock.calls[0][0].every((link) => Number.isInteger(link.top))).toBe(true)
  })

  it.each([
    ['`[[Mira]]` and [[Tom]]', ['Tom']],
    ['```\n[[Mira]]\n```\n\n[[Tom]]', ['Tom']],
    ['\\[[Mira]] and \\\\[[Tom]]', ['Tom']],
    ['[[Mira\\]] and [[Tom]]', ['Tom']],
    ['[[Mira and [[Tom]]', ['Tom']],
    ['[[Mira] and [[ ]] and [[|her]]', []],
    ['![the [[Mira]]](https://example.com/a.png) [[Tom]]', ['Tom']],
    ['<div>[[Mira]]</div>\n\n<b>[[Tom]]</b>', ['Tom']],
    ['[a site](https://example.com/[[Mira]]) [[Tom]]', ['Tom']],
    ['| Who |\n|---|\n| [[Mira|her]] |\n| `[[Tom]]` |', ['Mira']],
    ['[to [[Mira]] here](https://example.com)', ['Mira']],
    ['> - ## *[[Mira]]*', ['Mira']],
  ])("goes by what the entity's page links: %j", async (story, linked) => {
    const onPage: string[] = []
    const resolve = (name: string) => {
      onPage.push(name)
      return '/'
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <WikiLinkMarkdown resolveLink={resolve}>{story}</WikiLinkMarkdown>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect([...new Set(onPage)]).toEqual(linked)
    const { onLinks } = setup(story)
    await frames()
    expect(names(onLinks) ?? []).toEqual(linked)
  })

  it('tells only what is new, at most once per frame', async () => {
    const { onLinks } = setup('[[Mira]] ')
    await waitFor(() => expect(onLinks).toHaveBeenCalledTimes(1))
    cursorAt(9)
    type('kept the gate')
    await frames()
    expect(onLinks).toHaveBeenCalledTimes(1)
    type(' with [[Tom]] and [[Ann]]')
    await frames()
    expect(onLinks).toHaveBeenCalledTimes(2)
    expect(names(onLinks)).toEqual(['Mira', 'Tom', 'Ann'])
    editor().dispatch({ changes: { from: 0, to: text().length }, userEvent: 'delete' })
    await frames()
    expect(onLinks).toHaveBeenCalledTimes(3)
    expect(names(onLinks)).toEqual([])
  })

  it('stays quiet about a story without links, and once the page is left', async () => {
    const { onLinks, unmount } = setup('No links')
    await frames()
    type('[[Mira]]')
    unmount()
    await frames()
    expect(onLinks).not.toHaveBeenCalled()
  })

  it('finds a link far below what is on the screen', async () => {
    const { onLinks } = setup(`[[Mira]]\n\n${'A long story. \n\n'.repeat(12_000)}[[Tom]]`)
    expect(text().length).toBeGreaterThan(180_000)
    await waitFor(() => expect(names(onLinks)).toEqual(['Mira', 'Tom']), { timeout: 5000 })
    const [mira, tom] = onLinks.mock.calls.at(-1)![0]
    expect(tom.top).toBeGreaterThan(mira.top + 100_000)
  })
})
