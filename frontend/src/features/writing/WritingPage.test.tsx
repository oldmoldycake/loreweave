import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { onlineManager, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Link, Route, Routes } from 'react-router'
import {
  getGraphOverviewQueryKey,
  getWorldQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import { entity, field, OLD, serve } from '../../test/entityServer'
import { renderWithProviders } from '../../test/helpers'
import Cloth from '../cloth/Cloth'
import WritingPage from './WritingPage'

// The real one, with its props written down.
vi.mock('../cloth/Cloth', async (original) => {
  const real = await original<typeof import('../cloth/Cloth')>()
  return { default: vi.fn(real.default) }
})
const cloth = () => vi.mocked(Cloth).mock.lastCall![0]

const NEW = '/worlds/w1/entities/new'
const EDIT = '/worlds/w1/entities/e1/edit'
const CREATE = 'POST /entities'
const UPDATE = 'PATCH /entities/e1'

const EDIT_NEXT = '/worlds/w1/entities/e2/edit'
const OVERVIEW = 'GET /graph/overview'

/** jsdom has no width, so this answers what CSS would ask. */
const windowIs = (width: number) =>
  vi.stubGlobal('matchMedia', (media: string) =>
    Object.assign(new EventTarget(), {
      media,
      matches: width < Number(/^\(width < (\d+)px\)$/.exec(media)?.[1] ?? 0),
    }),
  )

const CALENDAR = {
  id: 'cal-1', name: 'Reckoning', description: '', anchor_day_offset: 0, epoch_weekday: 0,
  is_active: true,
  eras: [
    { id: 'era-1', position: 0, name: 'First Age', abbreviation: 'FA', year_count: null,
      counts_backward: false },
  ],
  months: [
    { id: 'm-1', position: 0, name: 'Firstmonth', day_count: 30, is_intercalary: false },
    { id: 'm-2', position: 1, name: 'Secondmonth', day_count: 30, is_intercalary: false },
  ],
  weekdays: ['Oneday', 'Twoday'],
  leap_rules: [],
}

let server: ReturnType<typeof serve>
let client: QueryClient
beforeEach(() => {
  server = serve()
  vi.mocked(Cloth).mockClear()
})
afterEach(() => vi.unstubAllGlobals())

function Client() {
  client = useQueryClient()
  return null
}

function open(route: string) {
  const { router, unmount } = renderWithProviders(
    <>
      <Client />
      <Link to="/worlds/w1/entities/e2/edit">Tomas</Link>
      <Routes>
        <Route path="/worlds/:worldId" element={<p>the home page</p>} />
        <Route path="/worlds/:worldId/entities/new" element={<WritingPage />} />
        <Route path="/worlds/:worldId/entities/:entityId" element={<p>the entity page</p>} />
        <Route path="/worlds/:worldId/entities/:entityId/edit" element={<WritingPage />} />
      </Routes>
    </>,
    { route },
  )
  const address = () => router.state.location.pathname + router.state.location.search
  return { router, address, unmount }
}

const name = () => screen.getByRole('textbox', { name: 'Name' })
const summary = () => screen.getByRole('textbox', { name: 'Summary' })
const story = () => screen.getByRole('textbox', { name: 'Story' })
const editor = () => EditorView.findFromDOM(story())!
const text = () => editor().state.doc.toString()
const ready = () => screen.findByRole('textbox', { name: 'Name' })

const button = (label: string | RegExp) => screen.getByRole('button', { name: label })
const press = (label: string | RegExp) => userEvent.click(button(label))
const save = () => press(/^Save/)
const panel = () => screen.queryByRole('region', { name: 'Details' })
const openPanel = () => press('Details')
const isTyping = () => document.querySelector('[data-typing]') !== null

/** Writes at the end of the story, like a person. */
function write(letters: string) {
  act(() => {
    const { length } = editor().state.doc
    editor().dispatch({
      changes: { from: length, insert: letters },
      selection: { anchor: length + letters.length },
      userEvent: 'input.type',
    })
  })
}

const sent = (route: string) => server.sent.filter((s) => s.route === route).map((s) => s.body)

describe('saving', () => {
  it('stays on the page after saving, at the address of the new entity', async () => {
    const { router, address } = open('/worlds/w1')
    await act(() => router.navigate(NEW))
    await userEvent.type(await ready(), 'Nan')
    write('She keeps bees.')
    expect(screen.queryByRole('link', { name: 'View page' })).toBeNull()
    await save()
    expect(await screen.findByText('Entity created')).toBeInTheDocument()
    await waitFor(() => expect(address()).toBe('/worlds/w1/entities/e9/edit'))
    expect(name()).toHaveValue('Nan')
    expect(text()).toBe('She keeps bees.')
    expect(screen.getByRole('link', { name: 'View page' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/e9',
    )
    expect(server.entities.e9).toMatchObject({ name: 'Nan', body: 'She keeps bees.' })
    // In the place of `new`, which would offer an empty page.
    await act(() => router.navigate(-1))
    expect(screen.getByText('the home page')).toBeInTheDocument()
  })

  it('keeps the cursor, and what undo knows', async () => {
    const { address } = open(NEW)
    await userEvent.type(await ready(), 'Nan')
    write('One. ')
    const { dom } = editor()
    act(() => editor().focus())
    fireEvent.keyDown(story(), { key: 's', ctrlKey: true })
    await waitFor(() => expect(address()).toBe('/worlds/w1/entities/e9/edit'))
    expect(editor().dom).toBe(dom)
    expect(story()).toHaveFocus()

    write('Two.')
    await save()
    expect(await screen.findByText('Entity saved')).toBeInTheDocument()
    expect(editor().dom).toBe(dom)
    act(() => void undo(editor()))
    act(() => void undo(editor()))
    expect(text()).toBe('')
  })

  it('goes to the address of the new entity also when only its tags failed', async () => {
    const { address } = open(NEW)
    server.refuse['PATCH /entities/e9/tags'] = { status: 422, detail: 'Too many tags' }
    await userEvent.type(await ready(), 'Nan')
    await openPanel()
    await userEvent.type(screen.getByLabelText('Tags'), 'sea{Enter}')
    await save()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Saved, but not the tags: Too many tags',
    )
    await waitFor(() => expect(address()).toBe('/worlds/w1/entities/e9/edit'))
    expect(screen.queryByText('Entity created')).toBeNull()
  })

  it('saves with Ctrl+S and Cmd+S', async () => {
    open(EDIT)
    await ready()
    const pressed = (target: Element, init: KeyboardEventInit) => {
      const event = createEvent.keyDown(target, { key: 's', ...init })
      fireEvent(target, event)
      return event
    }
    write(' two')
    expect(pressed(story(), { ctrlKey: true }).defaultPrevented).toBe(true)
    await waitFor(() => expect(sent(UPDATE)).toHaveLength(1))
    await screen.findByText('Entity saved')

    // Also with nothing unsaved, from anywhere, and with Caps Lock.
    await openPanel()
    const notes = screen.getByLabelText('Dev notes (private, non-canon)')
    expect(pressed(notes, { metaKey: true }).defaultPrevented).toBe(true)
    await waitFor(() => expect(sent(UPDATE)).toHaveLength(2))
    await waitFor(() => expect(button(/^Save/)).not.toHaveTextContent('Saving…'))
    expect(pressed(document.body, { ctrlKey: true, key: 'S' }).defaultPrevented).toBe(true)
    await waitFor(() => expect(sent(UPDATE)).toHaveLength(3))

    expect(pressed(notes, {}).defaultPrevented).toBe(false)
    expect(pressed(notes, { ctrlKey: true, key: 'p' }).defaultPrevented).toBe(false)
  })

  it('saves once, however long Ctrl+S is held', async () => {
    open(EDIT)
    await ready()
    const hold = (repeat: boolean) => {
      const event = createEvent.keyDown(story(), { key: 's', ctrlKey: true, repeat })
      fireEvent(story(), event)
      return event
    }
    hold(false)
    expect(button(/^Saving…/)).toBeInTheDocument()
    await screen.findByText('Entity saved')
    // The browser would offer to save the page.
    expect(hold(true).defaultPrevented).toBe(true)
    expect(screen.queryByText('Saving…')).toBeNull()
    expect(sent(UPDATE)).toHaveLength(1)
  })

  it('makes one entity of two saves, and goes on saying that something is unsaved', async () => {
    open(NEW)
    const answer = server.hold(CREATE)
    await userEvent.type(await ready(), 'Nan')
    await save()
    const button = screen.getByRole('button', { name: /^Saving…/ })
    expect(button).toHaveFocus()
    expect(button).toBeEnabled()
    const event = createEvent.keyDown(button, { key: 's', ctrlKey: true })
    fireEvent(button, event)
    expect(event.defaultPrevented).toBe(true)
    await userEvent.click(button)
    expect(screen.getByText('0 words, not saved yet')).toBeInTheDocument()
    await answer()
    expect(await screen.findByText('0 words, saved')).toBeInTheDocument()
    expect(sent(CREATE)).toHaveLength(1)
    expect(server.sent).toHaveLength(1)
  })

  it('drops ?version= once it is restored', async () => {
    const { router, address } = open('/worlds/w1')
    await act(() => router.navigate(`${EDIT}?version=1`))
    await ready()
    const { dom } = editor()
    expect(text()).toBe('none')
    expect(
      screen.getByText(/^This is version 1, from .*2026.* Save to restore it\.$/),
    ).toBeInTheDocument()
    expect(screen.getByText(/^Tags, images and relationships stay as they are now\.$/))
      .toBeInTheDocument()
    expect(screen.getByText('1 word, not saved yet')).toBeInTheDocument()
    await save()
    await waitFor(() => expect(address()).toBe(EDIT))
    expect(screen.queryByText(/^This is version 1/)).toBeNull()
    expect(text()).toBe('none')
    expect(editor().dom).toBe(dom)
    expect(server.entities.e1.body).toBe('none')
    await act(() => router.navigate(-1))
    expect(screen.getByText('the home page')).toBeInTheDocument()
  })

  it('takes the notice about a version away only when nobody writes', async () => {
    open(`${EDIT}?version=1`)
    await ready()
    const answer = server.hold(UPDATE)
    await save()
    write('!')
    await answer()
    expect(await screen.findByText('Entity saved')).toBeInTheDocument()
    expect(isTyping()).toBe(true)
    expect(screen.getByText(/^This is version 1/)).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByText(/^This is version 1/)).toBeNull()
  })

  it('says what failed until it is saved', async () => {
    open(EDIT)
    await ready()
    server.refuse[UPDATE] = { status: 503, detail: 'Try again in a minute' }
    write(' two')
    await save()
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in a minute')
    expect(await screen.findByText('2 words, not saved yet')).toBeInTheDocument()
    server.refuse = {}
    await save()
    await screen.findByText('Entity saved')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('the page', () => {
  it('has the way back while it loads, and nothing to save', async () => {
    const answer = server.hold('GET /entities/e1')
    open(EDIT)
    expect(await screen.findByRole('link', { name: 'Aria' })).toHaveAttribute('href', '/worlds/w1')
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull()
    await answer()
    expect(await ready()).toHaveValue('Mira')
    expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'Edit Mira' })).toBeInTheDocument()
  })

  it('surfaces an error when the entity types fail to load', async () => {
    server.refuse['GET /entities/types'] = { status: 500, detail: 'boom' }
    open(NEW)
    expect(await screen.findByText(/could not load entity types/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull()
    expect(screen.getByRole('link', { name: 'Aria' })).toBeInTheDocument()
  })

  it('leads back to the history if a version cannot be loaded', async () => {
    server.refuse['GET /entities/e1/versions/9'] = { status: 404, detail: 'Version not found' }
    open(`${EDIT}?version=9`)
    expect(await screen.findByText('Version not found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to its history' })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/e1/history',
    )
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull()
  })

  it('starts a new entity in its name, unless a link brought one', async () => {
    const { unmount } = open(NEW)
    expect(await ready()).toHaveFocus()
    expect(screen.getByRole('heading', { level: 1, name: 'New entity' })).toBeInTheDocument()
    expect(screen.getByText('0 words, not saved yet')).toBeInTheDocument()
    unmount()
    open(`${NEW}?name=The%20Tally`)
    expect(await ready()).toHaveValue('The Tally')
    expect(name()).not.toHaveFocus()
  })

  it('brings nothing of one entity into the next', async () => {
    const { address } = open(EDIT)
    await ready()
    write(' and only')
    await save()
    await screen.findByText('Entity saved')
    await userEvent.click(screen.getByRole('link', { name: 'Tomas' }))
    await waitFor(() => expect(name()).toHaveValue('Tomas'))
    expect(address()).toBe('/worlds/w1/entities/e2/edit')
    expect(text()).toBe('two')
    act(() => void undo(editor()))
    expect(text()).toBe('two')
  })

  it('leaves behind all that belongs to an entity', async () => {
    const { router } = open(`${EDIT}?version=1`)
    await ready()
    await openPanel()
    await userEvent.type(screen.getByLabelText('Tags'), 'se')
    write('!')
    // With the keyboard alone, which doesn't end typing.
    await act(() => router.navigate(EDIT_NEXT))
    expect(isTyping()).toBe(true)
    expect(screen.getByText(/^This is version 1/)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Leave' }))
    await waitFor(() => expect(name()).toHaveValue('Tomas'))
    expect(screen.queryByText(/^This is version 1/)).toBeNull()
    expect(panel()).toBeNull()
    expect(isTyping()).toBe(false)
    expect(cloth()).toMatchObject({ still: false })
    expect(screen.getByText('1 word, saved')).toBeInTheDocument()

    await openPanel()
    expect(screen.getByLabelText('Tags')).toHaveValue('')
    await userEvent.keyboard('{Escape}')
    expect(button('Details')).toHaveFocus()
  })

  it('counts the words of the story, without its marks', async () => {
    server.entities.e1.body = '## The siege\n\n**Nineteen** days with [[Mira of Aria|her]] -- so.'
    open(EDIT)
    await ready()
    expect(screen.getByText('7 words, saved')).toBeInTheDocument()
    write(' Cold')
    expect(screen.getByText('7 words, not saved yet')).toBeInTheDocument()
    expect(await screen.findByText('8 words, not saved yet')).toBeInTheDocument()
  })

  it('asks before unsaved text is left, also a tag that is only half typed', async () => {
    const { address } = open(EDIT)
    await ready()
    await openPanel()
    await userEvent.type(screen.getByLabelText('Tags'), 'se')
    await userEvent.click(screen.getByRole('link', { name: 'Aria' }))
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    await press('Leave')
    expect(await screen.findByText('the home page')).toBeInTheDocument()
    expect(address()).toBe('/worlds/w1')
  })

  it('does not bring anyone back who left while a new entity was being saved', async () => {
    const { address } = open(NEW)
    const answer = server.hold(CREATE)
    await userEvent.type(await ready(), 'Nan')
    await save()
    await userEvent.click(screen.getByRole('link', { name: 'Aria' }))
    await screen.findByRole('alertdialog')
    await answer()
    expect(await screen.findByText('the home page')).toBeInTheDocument()
    expect(await screen.findByText('Entity created')).toBeInTheDocument()
    expect(address()).toBe('/worlds/w1')
  })
})

describe('someone who may only read', () => {
  const WORLD = 'GET '
  const refusal = () => screen.findByRole('heading', { name: 'Editors only' })
  /** The page asks for the world again, and has drawn the answer. */
  const becomesViewer = () =>
    act(async () => {
      server.role = 'viewer'
      await client.refetchQueries({ queryKey: getWorldQueryKey({ path: { world_id: 'w1' } }) })
      await new Promise((resolve) => setTimeout(resolve))
    })

  it.each([
    [`${NEW}?name=Nan`, 'Back to all entities', '/worlds/w1/entities'],
    [EDIT, 'Back to the entity', '/worlds/w1/entities/e1'],
    [`${EDIT}?version=1`, 'Back to the entity', '/worlds/w1/entities/e1'],
  ])('is told so at %s, and led back', async (route, label, to) => {
    server.role = 'viewer'
    open(route)
    expect(await refusal()).toBeInTheDocument()
    expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', to)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull()
  })

  it('cannot save with the keyboard either', async () => {
    server.role = 'viewer'
    open(`${NEW}?name=Nan`)
    await refusal()
    await act(async () => {}) // the types are there
    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })
    await act(async () => {})
    expect(server.sent).toEqual([])
    expect(await refusal()).toBeInTheDocument()
  })

  it('can write as long as the page does not know, and keeps what is written then', async () => {
    server.role = 'viewer'
    const answer = server.hold(WORLD)
    open(NEW)
    await userEvent.type(await ready(), 'Nan')
    await answer()
    expect(await screen.findByRole('link', { name: 'Aria' })).toBeInTheDocument()
    expect(name()).toHaveValue('Nan')
    server.refuse[CREATE] = { status: 403, detail: 'Insufficient role' }
    await save()
    expect(await screen.findByRole('alert')).toHaveTextContent('Insufficient role')
    expect(name()).toHaveValue('Nan')
  })

  it('can write if the page cannot find out', async () => {
    server.role = 'viewer'
    server.refuse[WORLD] = { status: 500, detail: 'boom' }
    open(NEW)
    await userEvent.type(await ready(), 'Nan')
    expect(name()).toHaveValue('Nan')
  })

  it('is told so also if the page is open already, as long as nothing is written', async () => {
    open(EDIT)
    await ready()
    await openPanel()
    await becomesViewer()
    expect(await refusal()).toBeInTheDocument()
    expect(panel()).toBeNull()
  })

  it.each([
    ['unsaved text', false],
    ['a page that has just been saved', true],
  ])('keeps %s when that changes while they write', async (_, isSaved) => {
    open(EDIT)
    await ready()
    write(' two')
    const field = name()
    if (isSaved) {
      await save()
      await screen.findByText('Entity saved')
    }
    await becomesViewer()
    expect(name()).toBe(field)
    expect(text()).toBe('one two')
    expect(button(/^Save/)).toBeInTheDocument()
  })

  it('keeps also a tag that is only half typed', async () => {
    open(EDIT)
    await ready()
    await openPanel()
    await userEvent.type(screen.getByLabelText('Tags'), 'se')
    await becomesViewer()
    expect(screen.getByLabelText('Tags')).toHaveValue('se')
    expect(text()).toBe('one')
  })
})

describe('name and summary', () => {
  it('move on with Enter, down to the story', async () => {
    open(NEW)
    await userEvent.type(await ready(), 'Nan{Enter}')
    expect(name()).toHaveValue('Nan')
    expect(summary()).toHaveFocus()
    await userEvent.type(summary(), 'Beekeeper.{Enter}')
    expect(summary()).toHaveValue('Beekeeper.')
    expect(story()).toHaveFocus()
  })

  it('leave Enter to an input method that is composing', async () => {
    open(NEW)
    await ready()
    fireEvent.keyDown(name(), { key: 'Enter', isComposing: true })
    fireEvent.keyDown(name(), { key: 'Enter', keyCode: 229 }) // Safari
    expect(name()).toHaveFocus()
  })

  it('turn pasted line breaks into spaces, and keep their limits', async () => {
    open(NEW)
    await ready()
    await userEvent.paste('The\nTally\r\nof Aria')
    expect(name()).toHaveValue('The Tally of Aria')
    expect(name()).toHaveAttribute('maxlength', '200')
    expect(summary()).toHaveAttribute('maxlength', '1000')
  })

  it('stop a save without a name, right at the title', async () => {
    open(NEW)
    await ready()
    act(() => editor().focus())
    await save()
    expect(await screen.findByText('Name is required.')).toBeInTheDocument()
    expect(name()).toHaveFocus()
    expect(name()).toBeInvalid()
    expect(name()).toHaveAccessibleDescription('Name is required.')
    expect(panel()).toBeNull()
    expect(server.sent).toEqual([])
    // The browser has no say in it, so no bubbles of its own.
    expect(name()).not.toBeRequired()
    expect(name().closest('form')).toBeNull()
    await userEvent.type(name(), 'N')
    expect(screen.queryByText('Name is required.')).toBeNull()
    expect(name()).toBeValid()
  })
})

describe('the panel', () => {
  it('opens and closes with its button, and says so', async () => {
    open(EDIT)
    await ready()
    expect(panel()).toBeNull()
    expect(button('Details')).toHaveAttribute('aria-expanded', 'false')
    await openPanel()
    expect(button('Details')).toHaveAttribute('aria-expanded', 'true')
    expect(button('Details')).toHaveAttribute('aria-controls', panel()!.id)
    expect(button('Details')).toHaveFocus()
    await press('Details')
    expect(panel()).toBeNull()
  })

  it('shows the type above the title, and opens the panel there', async () => {
    open(EDIT)
    await ready()
    await press('Type: Person')
    expect(within(panel()!).getByLabelText('Type')).toHaveFocus()
    await userEvent.click(within(panel()!).getByLabelText('Type'))
    await userEvent.click(await screen.findByRole('option', { name: 'Place' }))
    expect(button('Type: Place')).toBeInTheDocument()
    expect(await screen.findByLabelText('f-size')).toBeInTheDocument()
    await save()
    await screen.findByText('Entity saved')
    expect(server.entities.e1.entity_type_id).toBe('t-place')
  })

  it('closes the panel with Escape, back to its button', async () => {
    open(EDIT)
    await ready()
    await openPanel()
    await userEvent.click(screen.getByLabelText('Dev notes (private, non-canon)'))
    await userEvent.keyboard('{Escape}')
    expect(panel()).toBeNull()
    expect(button('Details')).toHaveFocus()

    await press('Type: Person')
    await press('Close details')
    expect(panel()).toBeNull()
    expect(button('Type: Person')).toHaveFocus()
  })

  it('leaves Escape to an open list first, and the cursor in the text', async () => {
    open(EDIT)
    await ready()
    await openPanel()
    await userEvent.click(within(panel()!).getByLabelText('Type'))
    await screen.findByRole('listbox')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(panel()).toBeInTheDocument()

    act(() => editor().focus())
    const taken = createEvent.keyDown(story(), { key: 'Escape' })
    taken.preventDefault() // as the list after `[[` does
    fireEvent(story(), taken)
    expect(panel()).toBeInTheDocument()
    fireEvent.keyDown(story(), { key: 'Escape' })
    expect(panel()).toBeNull()
    expect(story()).toHaveFocus()
  })

  it('opens the panel at the field that stops a save', async () => {
    open(NEW)
    await userEvent.type(await ready(), 'Nan')
    await openPanel()
    const year = () => within(screen.getByTestId('date-start')).getByLabelText('Year')
    await userEvent.type(year(), 'abc')
    await press('Details')
    expect(panel()).toBeNull()
    await save()
    expect(panel()).toBeInTheDocument()
    expect(year()).toHaveFocus()
    expect(year()).toBeInvalid()
    expect(year()).toHaveAccessibleDescription('Date parts must be numbers')
    expect(server.sent).toEqual([])

    // The same again: someone who saves again hears it again.
    act(() => name().focus())
    await save()
    expect(year()).toHaveFocus()
    await userEvent.clear(year())
    expect(screen.queryByText('Date parts must be numbers')).toBeNull()
  })

  // Up to 700 px it comes from below and lies over the sheet.
  describe.each([
    { width: 700, stays: false },
    { width: 701, stays: true },
  ])('in a window of $width px', ({ width, stays }) => {
    beforeEach(() => windowIs(width))
    const isOpen = () => panel() !== null

    it(`${stays ? 'stays' : 'gives way'} when the name stops a save`, async () => {
      open(NEW)
      await ready()
      await openPanel()
      await userEvent.type(screen.getByLabelText('Tags'), 'sea')
      await save()
      expect(screen.getByText('Name is required.')).toBeInTheDocument()
      expect(name()).toHaveFocus()
      expect(isOpen()).toBe(stays)
      await userEvent.type(name(), 'Nan')
      await save()
      await screen.findByText('Entity created')
      expect(sent('PATCH /entities/e9/tags')).toEqual([{ add: ['sea'], remove: [] }])
    })

    it(`${stays ? 'stays' : 'gives way'} when the focus moves into the sheet`, async () => {
      open(EDIT)
      await ready()
      await openPanel()
      act(() => screen.getByRole('checkbox', { name: 'Hidden from public' }).focus())
      expect(isOpen()).toBe(true)
      await userEvent.tab()
      expect(button('Type: Person')).toHaveFocus()
      expect(isOpen()).toBe(stays)
      await userEvent.tab()
      expect(name()).toHaveFocus()

      if (!stays) await openPanel()
      await userEvent.type(screen.getByLabelText('Tags'), 'sea')
      act(() => editor().focus())
      expect(story()).toHaveFocus()
      expect(isOpen()).toBe(stays)
      if (!stays) await openPanel()
      expect(button('remove sea')).toBeInTheDocument()
    })

    it('opens from the title and closes back to it', async () => {
      open(EDIT)
      await ready()
      await press('Type: Person')
      expect(within(panel()!).getByLabelText('Type')).toHaveFocus()
      await userEvent.keyboard('{Escape}')
      expect(isOpen()).toBe(false)
      expect(button('Type: Person')).toHaveFocus()
    })
  })

  it('gives way in a window that got narrower, also if the name has the focus already', async () => {
    windowIs(701)
    open(NEW)
    await ready()
    await openPanel()
    act(() => name().focus())
    expect(panel()).toBeInTheDocument()
    windowIs(700) // a phone is turned upright
    fireEvent.keyDown(name(), { key: 's', ctrlKey: true })
    expect(screen.getByText('Name is required.')).toBeInTheDocument()
    expect(name()).toHaveFocus()
    expect(panel()).toBeNull()
  })

  it('takes the cursor out of the text, also where a click does not', async () => {
    open(EDIT)
    await ready()
    act(() => editor().focus())
    fireEvent.click(button('Details')) // Safari gives no focus to buttons
    expect(panel()).toBeInTheDocument()
    expect(button('Details')).toHaveFocus()
  })

  it('stays as it is over the first save', async () => {
    const { address } = open(NEW)
    await userEvent.type(await ready(), 'Nan')
    await openPanel()
    await userEvent.type(screen.getByLabelText('Tags'), 'sea{Control>}s{/Control}')
    await waitFor(() => expect(address()).toBe('/worlds/w1/entities/e9/edit'))
    await userEvent.keyboard('salt')
    expect(screen.getByLabelText('Tags')).toHaveFocus()
    expect(screen.getByLabelText('Tags')).toHaveValue('salt')
    expect(button('remove sea')).toBeInTheDocument()
  })

  it('blocks a number that is not finite, at its field', async () => {
    open(NEW)
    await userEvent.type(await ready(), 'Frodo')
    await openPanel()
    const age = await screen.findByLabelText('f-age')
    // In real browsers a number input keeps the syntactically valid '1e400',
    // which Number() parses to Infinity, and JSON.stringify(Infinity) is null,
    // which clears the field. jsdom is stricter and makes '' of it, so emulate
    // the browser by replacing jsdom's value accessor before firing the change.
    let raw = '1e400'
    Object.defineProperty(age, 'value', {
      configurable: true,
      get: () => raw,
      set: (v: unknown) => {
        raw = String(v)
      },
    })
    fireEvent.change(age)
    await save()
    expect(await screen.findByText(/finite number/i)).toBeInTheDocument()
    expect(age).toHaveFocus()
    expect(server.sent).toEqual([])
  })

  it('sends the parts of a date that are set, and no others', async () => {
    open(NEW)
    await userEvent.type(await ready(), 'Siege of Port Amber')
    await openPanel()
    const from = within(screen.getByTestId('date-start'))
    await userEvent.type(from.getByLabelText('Year'), '521')
    await userEvent.type(from.getByLabelText('Month'), '4')
    await save()
    await waitFor(() => expect(sent(CREATE)).toHaveLength(1))
    expect(sent(CREATE)[0]).toMatchObject({ start_year: 521, start_month: 4 })
    expect(sent(CREATE)[0]).not.toHaveProperty('start_day')
  })

  it('has the dates of an entity, and clears one with an explicit null', async () => {
    server.entities.e1.start_year = 0
    open(EDIT)
    await ready()
    await openPanel()
    const year = within(screen.getByTestId('date-start')).getByLabelText('Year')
    expect(year).toHaveValue('0')
    await userEvent.clear(year)
    await save()
    await waitFor(() => expect(sent(UPDATE)).toHaveLength(1))
    expect(sent(UPDATE)[0].start_year).toBeNull()
  })

  it('labels each date control visibly once the calendar loads', async () => {
    server.calendars = [CALENDAR]
    open(NEW)
    await ready()
    await openPanel()
    const from = within(screen.getByTestId('date-start'))
    const to = within(screen.getByTestId('date-end'))
    await from.findByLabelText('Era')
    for (const label of ['Era', 'Year', 'Month', 'Day']) {
      for (const side of [from, to])
        expect(
          document.querySelector(`label[for="${side.getByLabelText(label).id}"]`),
        ).toHaveTextContent(label)
      expect(from.getByLabelText(label)).not.toBe(to.getByLabelText(label))
    }
    expect(screen.queryByLabelText('start era')).toBeNull()
    expect(screen.queryByLabelText('start year')).toBeNull()
    expect(screen.getByText(/Dated entities appear on the timeline\./)).toBeInTheDocument()
  })

  it('offers the eras of the new calendar after a save that was refused because of it', async () => {
    server.calendars = [CALENDAR]
    Object.assign(server.entities.e1, { start_era_id: 'era-1', start_year: 5 })
    open(EDIT)
    await ready()
    await openPanel()
    const from = within(screen.getByTestId('date-start'))
    await from.findByLabelText('Era')

    const changed = "The world's calendar has changed — choose the start date again"
    server.calendars = [
      { ...CALENDAR, id: 'cal-2', eras: [{ ...CALENDAR.eras[0], id: 'era-2', abbreviation: 'SA' }] },
    ]
    server.refuse[UPDATE] = { status: 422, detail: changed }
    await userEvent.type(from.getByLabelText('Year'), '0')
    await save()
    expect(await screen.findByText(changed)).toBeInTheDocument()

    server.refuse = {}
    await userEvent.click(from.getByLabelText('Era'))
    await userEvent.click(await screen.findByRole('option', { name: 'SA' }))
    await save()
    await waitFor(() => expect(sent(UPDATE)).toHaveLength(2))
    expect(sent(UPDATE)[1]).toMatchObject({ start_era_id: 'era-2', start_year: 50 })
  })

  it('saves notes, and whether the entity is hidden, with everything else', async () => {
    open(NEW)
    await userEvent.type(await ready(), 'Nan')
    await openPanel()
    await userEvent.type(screen.getByLabelText('Dev notes (private, non-canon)'), 'A spy.')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Hidden from public' }))
    await save()
    await waitFor(() => expect(sent(CREATE)).toHaveLength(1))
    expect(sent(CREATE)[0]).toMatchObject({ dev_notes: 'A spy.', hidden_from_public: true })
  })

  it('takes tags with Enter, a comma, and on leaving the field', async () => {
    server.entities.e1.tags = [{ id: 'x', name: 'sea' }]
    open(EDIT)
    await ready()
    await openPanel()
    const tags = () =>
      screen.queryAllByRole('button', { name: /^remove / }).map((b) => b.ariaLabel!.slice(7))
    const box = screen.getByLabelText('Tags')
    await userEvent.type(box, '#Sea Folk{Enter}')
    expect(tags()).toEqual(['sea', 'sea-folk'])
    expect(box).toHaveValue('')
    await userEvent.type(box, 'old, sea, ,new')
    expect(tags()).toEqual(['sea', 'sea-folk', 'old'])
    expect(box).toHaveValue('new')
    await userEvent.tab()
    expect(tags()).toEqual(['sea', 'sea-folk', 'old', 'new'])
    await press('remove sea')
    expect(tags()).toEqual(['sea-folk', 'old', 'new'])
    expect(box).toHaveFocus()
    await save()
    await screen.findByText('Entity saved')
    expect(sent('PATCH /entities/e1/tags')).toEqual([{ add: ['sea-folk', 'old', 'new'], remove: ['sea'] }])
  })

  it('saves a tag that is typed but not added yet', async () => {
    open(EDIT)
    await ready()
    await openPanel()
    await userEvent.type(screen.getByLabelText('Tags'), 'sea')
    expect(screen.getByText('1 word, not saved yet')).toBeInTheDocument()
    await userEvent.keyboard('{Control>}s{/Control}')
    await screen.findByText('Entity saved')
    expect(sent('PATCH /entities/e1/tags')).toEqual([{ add: ['sea'], remove: [] }])
    expect(screen.getByLabelText('Tags')).toHaveValue('')
    expect(screen.getByText('1 word, saved')).toBeInTheDocument()
  })
})

describe('the public address', () => {
  const ADDRESS = `${window.location.origin}/p/aria/e/`
  const link = () => within(panel()!).queryByRole('link')
  const failure = () => within(panel()!).getByRole('alert')
  const UPDATE_SLUG = 'POST /entities/e1/slug'

  beforeEach(() => {
    server.published = true
  })

  it.each([
    ['a new entity', () => NEW],
    ['a hidden one', () => ((server.entities.e1.hidden_from_public = true), EDIT)],
    ['one in a world that is not published', () => ((server.published = false), EDIT)],
  ])('is not there for %s', async (_, route) => {
    open(route())
    await ready()
    await openPanel()
    expect(await screen.findByText('Aria')).toBeInTheDocument()
    expect(screen.queryByText('Public address')).toBeNull()
    expect(link()).toBeNull()
  })

  it('opens the public page in a new tab', async () => {
    open(EDIT)
    await ready()
    await openPanel()
    expect(link()).toHaveTextContent(`${ADDRESS}mira`)
    expect(link()).toHaveAttribute('href', `${ADDRESS}mira`)
    expect(link()).toHaveAttribute('target', '_blank')
    expect(screen.queryByRole('button', { name: 'Update public address' })).toBeNull()
  })

  it('goes by what is saved, not by what is typed', async () => {
    open(EDIT)
    await ready()
    await openPanel()
    await userEvent.type(name(), ' of Aldmoor')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Hidden from public' }))
    expect(link()).toHaveTextContent(`${ADDRESS}mira`)
    expect(screen.queryByRole('button', { name: 'Update public address' })).toBeNull()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Hidden from public' }))
    await save()
    await screen.findByText('Entity saved')
    expect(link()).toHaveTextContent(`${ADDRESS}mira`)
    expect(button('Update public address')).toHaveAccessibleDescription(/old links .* stop working/i)
  })

  it('is updated on its own, and leaves unsaved text alone', async () => {
    Object.assign(server.entities.e1, { slug: 'nan', slug_outdated: true })
    open(EDIT)
    await ready()
    await openPanel()
    write(' She keeps bees.')
    await userEvent.type(name(), 'bel')
    // Meanwhile in another tab.
    server.entities.e1.summary = 'A beekeeper.'
    await press('Update public address')
    await waitFor(() => expect(link()).toHaveTextContent(`${ADDRESS}mira`))
    expect(await screen.findByText('Public address updated')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Update public address' })).toBeNull()
    expect(link()).toHaveFocus() // the button is gone
    expect(server.sent.map((s) => s.route)).toEqual([UPDATE_SLUG])
    expect(name()).toHaveValue('Mirabel')
    expect(text()).toBe('one She keeps bees.')
    expect(await screen.findByText('4 words, not saved yet')).toBeInTheDocument()

    await save()
    await screen.findByText('Entity saved')
    expect(sent(UPDATE)).toEqual([{ name: 'Mirabel', body: 'one She keeps bees.' }])
  })

  it.each([
    ['works', undefined, 'Public address updated'],
    ['fails', 'offline', 'Could not reach the server — try again.'],
  ] as const)('leaves the cursor with someone who went on writing when it %s', async (_, refusal, said) => {
    server.entities.e1.slug_outdated = true
    if (refusal) server.refuse[UPDATE_SLUG] = refusal
    const answer = server.hold(UPDATE_SLUG)
    open(EDIT)
    await ready()
    await openPanel()
    await press('Update public address')
    act(() => editor().focus())
    await answer()
    await screen.findByText(said)
    expect(story()).toHaveFocus()
  })

  it.each([
    [{ status: 403, detail: 'Insufficient role' }, /^Insufficient role/],
    [{ status: 401, detail: 'Not authenticated' }, /^You're logged out\. Log in in another tab/],
    ['offline', /^Could not reach the server/],
  ] as const)('says at once why it could not be updated (%o)', async (refusal, reason) => {
    server.entities.e1.slug_outdated = true
    server.refuse[UPDATE_SLUG] = refusal
    open(EDIT)
    await ready()
    await openPanel()
    // The browser may be wrong about that, so it isn't asked.
    act(() => onlineManager.setOnline(false))
    try {
      await press('Update public address')
      await waitFor(() => expect(failure()).toHaveTextContent(reason))
      expect(button('Update public address')).toHaveAccessibleDescription(reason)
      expect(link()).toHaveTextContent(`${ADDRESS}mira`)
      server.refuse = {}
      await press('Update public address')
      await screen.findByText('Public address updated')
      expect(screen.queryByText(reason)).toBeNull()
    } finally {
      act(() => onlineManager.setOnline(true))
    }
  })

  it('forgets why once the address fits the name', async () => {
    Object.assign(server.entities.e1, { name: 'Nan', slug_outdated: true })
    server.refuse[UPDATE_SLUG] = 'offline'
    open(EDIT)
    await ready()
    await openPanel()
    await press('Update public address')
    await waitFor(() => expect(failure()).not.toBeEmptyDOMElement())
    for (const [now, outdated] of [['Mira', false], ['Bel', true]] as const) {
      await userEvent.clear(name())
      await userEvent.type(name(), now)
      await save()
      await waitFor(() =>
        expect(screen.queryAllByRole('button', { name: 'Update public address' })).toHaveLength(
          outdated ? 1 : 0,
        ),
      )
      expect(screen.queryByText(/Could not reach the server/)).toBeNull()
    }
  })

  it('keeps the focus on the button while it runs, and if it fails', async () => {
    server.entities.e1.slug_outdated = true
    server.refuse[UPDATE_SLUG] = 'offline'
    const answer = server.hold(UPDATE_SLUG)
    open(EDIT)
    await ready()
    await openPanel()
    await press('Update public address')
    const running = await screen.findByRole('button', { name: 'Updating…' })
    // A disabled one would lose it.
    expect(running).toBeEnabled()
    expect(running).toHaveAttribute('aria-disabled', 'true')
    expect(running).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await answer()
    await waitFor(() => expect(failure()).not.toBeEmptyDOMElement())
    expect(button('Update public address')).toHaveFocus()
    expect(sent(UPDATE_SLUG)).toHaveLength(1)
  })

  it.each([
    [
      'two presses at once',
      () => {
        const update = button('Update public address')
        act(() => {
          update.focus()
          update.click()
          update.click()
        })
      },
    ],
    [
      'another in a panel opened again',
      async () => {
        await press('Update public address')
        await openPanel() // which closes it
        expect(panel()).toBeNull()
        await openPanel()
        await press('Update public address')
      },
    ],
  ])('is updated once for %s', async (_, pressTwice) => {
    Object.assign(server.entities.e1, { slug: 'nan', slug_outdated: true })
    const answer = server.hold(UPDATE_SLUG)
    open(EDIT)
    await ready()
    await openPanel()
    await pressTwice()
    await answer()
    await waitFor(() => expect(link()).toHaveTextContent(`${ADDRESS}mira`))
    expect(await screen.findAllByText('Public address updated')).toHaveLength(1)
    expect(sent(UPDATE_SLUG)).toHaveLength(1)
    expect(link()).toHaveFocus()
  })
})

describe('typing', () => {
  it('fades the menus while typing, and brings them back', async () => {
    open(EDIT)
    await ready()
    expect(isTyping()).toBe(false)
    const move = (clientX: number) => fireEvent.pointerMove(document.body, { clientX })
    const starts: (() => unknown)[] = [
      () => write('!'),
      () => fireEvent.change(name(), { target: { value: 'Mir' } }),
      () => fireEvent.change(summary(), { target: { value: 'Queen' } }),
    ]
    const ends = [
      () => move(200),
      () => fireEvent.keyDown(story(), { key: 'Tab' }),
      () => fireEvent.keyDown(story(), { key: 'Escape' }),
      () => fireEvent.pointerDown(document.body),
    ]
    move(100)
    starts.forEach((start, i) => {
      start()
      expect(isTyping()).toBe(true)
      ends[i]()
      expect(isTyping()).toBe(false)
    })
    write('!')
    move(203) // only a nudge of the table
    fireEvent.keyDown(story(), { key: 'a' })
    expect(isTyping()).toBe(true)
    ends[3]()
    expect(isTyping()).toBe(false)
  })

  it('ends with a save, and does not begin in the panel', async () => {
    open(EDIT)
    await ready()
    await openPanel()
    await userEvent.type(screen.getByLabelText('Dev notes (private, non-canon)'), 'x')
    expect(isTyping()).toBe(false)
    write('!')
    expect(isTyping()).toBe(true)
    expect(cloth()).toMatchObject({ still: true })
    fireEvent.keyDown(story(), { key: 's', ctrlKey: true })
    expect(isTyping()).toBe(false)
    expect(cloth()).toMatchObject({ still: false })
    await screen.findByText('Entity saved')
  })
})

describe('the cloth', () => {
  it('weaves only after a save', async () => {
    open(NEW)
    await userEvent.type(await ready(), 'Nan')
    await waitFor(() => expect(Cloth).toHaveBeenCalled())
    const { world } = cloth()
    expect(cloth()).toMatchObject({ mood: 'ember', saves: 0, focus: undefined })
    expect(world.threads.map((t) => t.name)).toEqual(['Mira', 'Tomas'])

    // Another tab made one more, and something asks for the overview again.
    server.entities.e3 = entity({ id: 'e3', name: 'Ines' })
    const queryKey = getGraphOverviewQueryKey({ path: { world_id: 'w1' } })
    await act(() => client.invalidateQueries({ queryKey }))
    await userEvent.type(name(), 'a')
    expect(cloth().world).toBe(world)

    vi.mocked(Cloth).mockClear()
    await save()
    await waitFor(() => expect(cloth().saves).toBe(1))
    expect(cloth().world.threads.map((t) => t.name)).toEqual(['Mira', 'Tomas', 'Ines', 'Nana'])
    expect(cloth().focus).toBe('e9')
    // Never the new world before the save that weaves it.
    for (const [props] of vi.mocked(Cloth).mock.calls)
      expect(props.world === world).toBe(props.saves === 0)
  })

  it('has the links of a new entity first, as it can show only some', async () => {
    server.edges = [
      { source: 'e1', target: 'e2' },
      { source: 'e9', target: 'e2' },
    ]
    open(NEW)
    await userEvent.type(await ready(), 'Nan')
    await save()
    await waitFor(() => expect(cloth().saves).toBe(1))
    const { threads, links } = cloth().world
    expect(links.map((link) => link.map((i) => threads[i].id).sort())).toEqual([
      ['e2', 'e9'],
      ['e1', 'e2'],
    ])
  })

  it('weaves two quick saves at once', async () => {
    open(EDIT)
    await ready()
    await waitFor(() => expect(cloth().focus).toBe('e1'))
    const answer = server.hold(OVERVIEW)
    for (const letter of ['a', 'b']) {
      write(letter)
      await save()
      await waitFor(() => expect(button(/^Save/)).not.toHaveTextContent('Saving…'))
    }
    expect(sent(UPDATE)).toHaveLength(2)
    expect(cloth().saves).toBe(0)
    await answer()
    await waitFor(() => expect(cloth().saves).toBe(1))
    await waitFor(() => expect(client.isFetching()).toBe(0))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(cloth().saves).toBe(1)
  })

  it('does not weave a save that failed', async () => {
    open(EDIT)
    await ready()
    server.refuse[UPDATE] = { status: 503, detail: 'Try again in a minute' }
    write('!')
    await save()
    await screen.findByRole('alert')
    expect(cloth()).toMatchObject({ saves: 0, focus: 'e1' })
  })

  it('opens the entity of another thread, and asks about unsaved text first', async () => {
    const { address } = open(EDIT)
    await ready()
    await waitFor(() => expect(Cloth).toHaveBeenCalled())
    act(() => cloth().onOpen!('e1'))
    expect(address()).toBe(EDIT)
    write('!')
    act(() => cloth().onOpen!('e2'))
    await screen.findByRole('alertdialog')
    await press('Leave')
    expect(await screen.findByText('the entity page')).toBeInTheDocument()
    expect(address()).toBe('/worlds/w1/entities/e2')
  })

  it.each([UPDATE, OVERVIEW])(
    'keeps the save of one entity off the page of the next (slow: %s)',
    async (slow) => {
      const { address } = open(EDIT)
      await ready()
      await waitFor(() => expect(cloth().focus).toBe('e1'))
      write('!')
      const answer = server.hold(slow)
      await save()
      if (slow === OVERVIEW) await screen.findByText('Entity saved')
      await userEvent.click(screen.getByRole('link', { name: 'Tomas' }))
      if (slow === UPDATE) await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
      await waitFor(() => expect(name()).toHaveValue('Tomas'))
      await answer()
      // It did work, and it's the only thing that is said.
      expect(await screen.findByText('Entity saved')).toBeInTheDocument()
      await waitFor(() => expect(client.isFetching()).toBe(0))
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      expect(cloth()).toMatchObject({ focus: 'e2', saves: 0 })
      for (const [props] of vi.mocked(Cloth).mock.calls) expect(props.saves).toBe(0)
      expect(screen.getByText('1 word, saved')).toBeInTheDocument()
      // The cloth still knows whose page this is.
      act(() => cloth().onOpen!('e2'))
      expect(address()).toBe(EDIT_NEXT)
      act(() => cloth().onOpen!('e1'))
      expect(address()).toBe('/worlds/w1/entities/e1')
    },
  )

  it('belongs to the entity on the page', async () => {
    open(EDIT)
    await ready()
    await waitFor(() => expect(cloth().focus).toBe('e1'))
    write('!')
    await save()
    await waitFor(() => expect(cloth().saves).toBe(1))
    await userEvent.click(screen.getByRole('link', { name: 'Tomas' }))
    await waitFor(() => expect(name()).toHaveValue('Tomas'))
    expect(cloth()).toMatchObject({ focus: 'e2', saves: 1 })
  })
})

describe('linked entities', () => {
  const cards = () => {
    const group = screen.queryByRole('region', { name: 'Linked in this story' })
    return group ? within(group).getAllByRole('link') : []
  }
  const erase = (from: number, to: number) =>
    act(() => editor().dispatch({ changes: { from, to }, userEvent: 'delete' }))

  it('shows a card once, however often its name comes up, and removes it with the last link', async () => {
    server.entities.e1.body = '[[Tomas]], [[tomas|him]] and [[Tomas]]'
    open(EDIT)
    await waitFor(() => expect(cards()).toHaveLength(1))
    expect(cards()[0]).toHaveAccessibleName('Tomas')
    erase(0, 28)
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)))
    expect(text()).toBe(' [[Tomas]]')
    expect(cards()).toHaveLength(1)
    erase(1, 10)
    expect(cards()).toHaveLength(1) // not under someone's hands
    await waitFor(() => expect(cards()).toEqual([]))
  })

  it('links to the entity page', async () => {
    const { address } = open(EDIT)
    await ready()
    write(' and [[Tomas]]')
    await waitFor(() => expect(cards()).toHaveLength(1))
    await userEvent.click(cards()[0])
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Leave without saving?')
    expect(address()).toBe(EDIT)
    await press('Leave')
    expect(await screen.findByText('the entity page')).toBeInTheDocument()
    expect(address()).toBe('/worlds/w1/entities/e2')
  })

  describe('and the panel over them', () => {
    // jsdom has no layout, so these are places that Chromium gave them.
    const lies = (element: Element, [left, top, width, height]: number[]) =>
      vi
        .spyOn(element, 'getBoundingClientRect')
        .mockReturnValue({
          left, top, width, height, right: left + width, bottom: top + height,
        } as DOMRect)
    const nextFrame = () => act(() => new Promise((resolve) => requestAnimationFrame(resolve)))

    async function openWithPanel(width: number, place: number[]) {
      windowIs(width)
      server.entities.e1.body = '[[Tomas]]'
      open(EDIT)
      await waitFor(() => expect(cards()).toHaveLength(1))
      await openPanel()
      lies(panel()!, place)
    }

    it.each([
      ['Name', [39, 334, 666, 38]],
      ['Summary', [39, 386, 666, 30]],
      ['Story', [39, 450, 666, 300]],
    ])('stays when someone goes to the %s beside it', async (label, place) => {
      await openWithPanel(744, [368, 72, 360, 759])
      const field = screen.getByRole('textbox', { name: label })
      lies(field, place)
      await userEvent.click(field)
      await nextFrame()
      expect(field).toHaveFocus()
      expect(panel()).toBeInTheDocument()
    })

    it.each([
      ['is below it', 1440, [1048, 72, 360, 759], [966, 1204, 272, 108]],
      ['is covered by a fifth', 1000, [618, 72, 360, 759], [506, 792, 272, 108]],
      // 70% of its width, but not of its height.
      ['is covered by a quarter', 1440, [1048, 72, 360, 759], [966, 792, 272, 108]],
    ])('stays when the card with the focus %s', async (_, width, panelPlace, cardPlace) => {
      await openWithPanel(width, panelPlace)
      lies(cards()[0], cardPlace)
      act(() => cards()[0].focus())
      await nextFrame()
      expect(panel()).toBeInTheDocument()
    })

    it('goes when it hides more than half of the card with the focus', async () => {
      await openWithPanel(1440, [1048, 72, 360, 759])
      const card = lies(cards()[0], [966, 1504, 272, 108])
      act(() => cards()[0].focus())
      // Browsers tell about the focus first, and then scroll to it.
      card.mockRestore()
      lies(cards()[0], [966, 532, 272, 108])
      await nextFrame()
      expect(panel()).toBeNull()
      expect(cards()[0]).toHaveFocus()
    })
  })

  describe('that the overview does not have', () => {
    beforeEach(() => {
      server.beyond = ['e2', 'e3']
      server.entities.e1.body = '[[Tomas]] and [[Kellan]]'
      server.entities.e2.summary = 'Keeps the light.'
    })
    afterEach(() => vi.restoreAllMocks())
    const tomas = () => screen.getByRole('link', { name: 'Tomas', description: /./ })
    const settle = async () => {
      await act(() => new Promise((resolve) => setTimeout(resolve, 350)))
      await waitFor(() => expect(client.isFetching()).toBe(0))
    }
    const createKellan = () => {
      server.entities.e3 = entity({ id: 'e3', name: 'Kellan', slug: 'kellan', summary: 'New here.' })
    }
    let passed: number
    beforeEach(() => {
      passed = 0
      const now = Date.now
      vi.spyOn(Date, 'now').mockImplementation(() => now() + passed)
    })
    async function writeAndSave() {
      const before = sent(UPDATE).length
      write('.')
      await save()
      expect(sent(UPDATE)).toHaveLength(before + 1)
      await settle()
    }

    it('say what is new about them to someone who comes back', async () => {
      const { router } = open(EDIT)
      await waitFor(() => expect(cards()).toHaveLength(1))
      expect(tomas()).toHaveAccessibleDescription('Keeps the light.')

      await act(() => router.navigate(EDIT_NEXT))
      await waitFor(() => expect(summary()).toHaveValue('Keeps the light.'))
      await userEvent.clear(summary())
      await userEvent.type(summary(), 'Left the harbor.')
      await save()
      await waitFor(() => expect(sent('PATCH /entities/e2')).toHaveLength(1))
      createKellan()

      const answer = server.hold('GET /search')
      await act(() => router.navigate(EDIT))
      await waitFor(() => expect(cards()).toHaveLength(1))
      expect(tomas()).toHaveAccessibleDescription('Keeps the light.') // until the new answer is in
      await act(answer)
      await waitFor(() => expect(cards()).toHaveLength(2))
      expect(tomas()).toHaveAccessibleDescription('Left the harbor.')
      expect(cards()[1]).toHaveAccessibleDescription('New here.')
    })

    it('are asked for again with a save, if it is more than a minute since', async () => {
      open(EDIT)
      await waitFor(() => expect(cards()).toHaveLength(1))
      await settle()
      expect(server.searched.splice(0)).toEqual(['Tomas', 'Kellan'])
      server.entities.e2.summary = 'Left the harbor.'
      createKellan()
      await writeAndSave()
      expect(server.searched).toEqual([])

      passed += 60_000
      write('.')
      await settle()
      expect(server.searched).toEqual([]) // only with a save
      expect(tomas()).toHaveAccessibleDescription('Keeps the light.')
      await writeAndSave()
      expect(server.searched).toEqual(['Tomas', 'Kellan'])
      expect(cards()).toHaveLength(2)
      expect(tomas()).toHaveAccessibleDescription('Left the harbor.')

      await writeAndSave()
      expect(server.searched).toHaveLength(2)
    })

    it('keep their card if asking again fails, and lose it if they are gone', async () => {
      open(EDIT)
      await waitFor(() => expect(cards()).toHaveLength(1))
      await settle()
      server.searched = []
      server.refuse['GET /search'] = { status: 500, detail: 'boom' }
      passed += 60_000
      await writeAndSave()
      expect(server.searched).toEqual(['Tomas', 'Kellan'])
      expect(tomas()).toHaveAccessibleDescription('Keeps the light.')
      expect(screen.queryByRole('alert')).toBeNull()
      await writeAndSave()
      expect(server.searched).toHaveLength(2) // that try counts, too

      delete server.refuse['GET /search']
      delete server.entities.e2
      passed += 60_000
      await writeAndSave()
      expect(cards()).toEqual([])
    })
  })

  it('has no card for the entity itself, also once a new one is saved', async () => {
    const { address } = open(NEW)
    await userEvent.type(await ready(), 'Nan')
    write('[[Nan]] and [[Tomas]]')
    await waitFor(() => expect(cards()).toHaveLength(1))
    await save()
    await waitFor(() => expect(address()).toBe('/worlds/w1/entities/e9/edit'))
    await waitFor(() => expect(cloth().world.threads.map((t) => t.name)).toContain('Nan'))
    write('.')
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)))
    expect(cards().map((card) => card.getAttribute('href'))).toEqual(['/worlds/w1/entities/e2'])
  })

  it('makes no request without links', async () => {
    open(EDIT)
    await ready()
    await waitFor(() => expect(client.isFetching()).toBe(0))
    const { length } = server.asked
    write(' and more')
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)))
    expect(server.asked).toHaveLength(length)
    expect(server.asked.filter((route) => route === OVERVIEW)).toHaveLength(1)
  })
})

it('says that the type of a version stays, if that was deleted', async () => {
  server.versions[1] = { ...OLD, entity_type_id: null }
  server.fields['t-person'].push(field('f-home', 't-person', 'text'))
  open(`${EDIT}?version=1`)
  await ready()
  expect(screen.getByText(/So do the type and its fields/)).toBeInTheDocument()
})
