import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import AddRelationshipForm from './AddRelationshipForm'

const TYPES = [
  {
    id: 'rt-born', key: 'born-in', forward_label: 'born in', inverse_label: 'birthplace of',
    is_directional: true, is_symmetric: false, is_builtin: true, sort_order: 3,
  },
  {
    id: 'rt-ally', key: 'ally-of', forward_label: 'ally of', inverse_label: 'ally of',
    is_directional: false, is_symmetric: true, is_builtin: true, sort_order: 8,
  },
]

const CALENDAR = {
  id: 'c1', name: 'Reckoning', is_active: true, anchor_day_offset: 0, epoch_weekday: 0,
  eras: [{
    id: 'era', position: 0, name: 'Common Era', abbreviation: 'CE', year_count: null,
    counts_backward: false,
  }],
  months: [{ position: 0, name: 'Firstmonth', day_count: 30, is_intercalary: false }],
  weekdays: ['Oneday'], leap_rules: [],
}

function stubApi({ refuse = '' } = {}) {
  const sent: unknown[] = []
  const searches: (string | null)[] = []
  vi.stubGlobal('fetch', async (req: Request) => {
    const url = new URL(req.url)
    if (url.pathname.endsWith('/calendars')) return jsonResponse([CALENDAR])
    if (url.pathname.endsWith('/search')) {
      searches.push(url.searchParams.get('q'))
      return jsonResponse(
        ['Sam', 'Samwise'].map((name) => ({
          id: `e-${name}`, name, slug: name, entity_type_id: 't', rank: 1, snippet: '',
        })),
      )
    }
    sent.push(await req.json())
    return refuse ? jsonResponse({ detail: refuse }, 409) : jsonResponse({ id: 'r1' }, 201)
  })
  return { sent, searches }
}

function renderForm() {
  const onDone = vi.fn()
  renderWithProviders(
    <AddRelationshipForm worldId="w1" entityId="e-frodo" types={TYPES} onDone={onDone} />,
  )
  return onDone
}

const search = () => screen.getByPlaceholderText('find an entity…')
const add = () => screen.getByRole('button', { name: 'Add' })

async function pickSam() {
  await userEvent.type(search(), 'sa')
  await userEvent.click(await screen.findByRole('button', { name: 'Sam' }))
}

const openDetails = () => userEvent.click(screen.getByRole('button', { name: /^Add details/ }))

afterEach(() => vi.unstubAllGlobals())

describe('AddRelationshipForm', () => {
  it('offers each way to read a type once', async () => {
    stubApi()
    renderForm()
    await userEvent.click(screen.getByLabelText('relationship label'))
    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['born in', 'birthplace of', 'ally of'])
  })

  it('searches from the second letter, and lets the pick be undone', async () => {
    const { searches } = stubApi()
    renderForm()
    await userEvent.type(search(), 's')
    expect(searches).toEqual([])
    await userEvent.type(search(), 'a')
    await userEvent.click(await screen.findByRole('button', { name: 'Samwise' }))
    expect(searches).toEqual(['sa'])
    expect(screen.queryByRole('button', { name: 'Sam' })).toBeNull()
    expect(add()).toBeEnabled()

    await userEvent.click(screen.getByRole('button', { name: 'Remove Samwise' }))
    expect(add()).toBeDisabled()
    expect(search()).toHaveValue('')
  })

  it('sends all of it, with this entity first', async () => {
    const { sent } = stubApi()
    const onDone = renderForm()
    await pickSam()
    await openDetails()
    const from = within(screen.getByTestId('date-start'))
    await userEvent.click(await from.findByLabelText('Era'))
    await userEvent.click(await screen.findByRole('option', { name: /CE/ }))
    await userEvent.type(from.getByLabelText('Year'), '743')
    await userEvent.type(screen.getByLabelText('note'), 'In the old house')
    await userEvent.type(screen.getByLabelText('Weight'), '3')
    await userEvent.type(screen.getByLabelText('Tags'), 'home, , family ')
    await userEvent.click(add())
    expect(await screen.findByText('Relationship added')).toBeInTheDocument()
    expect(onDone).toHaveBeenCalledOnce()
    expect(sent).toEqual([
      {
        relationship_type_id: 'rt-born', source_entity_id: 'e-frodo', target_entity_id: 'e-Sam',
        start_era_id: 'era', start_year: 743,
        note: 'In the old house', weight: 3, tags: ['home', 'family'],
      },
    ])
  })

  it('needs no more than the other entity', async () => {
    const { sent } = stubApi()
    renderForm()
    await pickSam()
    await userEvent.click(add())
    await screen.findByText('Relationship added')
    expect(sent).toEqual([
      {
        relationship_type_id: 'rt-born', source_entity_id: 'e-frodo', target_entity_id: 'e-Sam',
        note: '', tags: [],
      },
    ])
  })

  it.each(['0', '-2', '1.5'])('explains that %s is no weight', async (weight) => {
    const { sent } = stubApi()
    renderForm()
    await pickSam()
    await openDetails()
    await userEvent.type(screen.getByLabelText('Weight'), weight)
    await userEvent.click(add())
    expect(screen.getByText('Weight must be a whole number from 1 up')).toBeInTheDocument()
    expect(sent).toEqual([])
    await userEvent.clear(screen.getByLabelText('Weight'))
    await userEvent.click(add())
    await waitFor(() => expect(sent).toHaveLength(1))
  })

  it('keeps everything as it was when adding is refused', async () => {
    stubApi({ refuse: 'These entities are already linked with this type' })
    const onDone = renderForm()
    await pickSam()
    await openDetails()
    await userEvent.type(screen.getByLabelText('note'), 'In the old house')
    await userEvent.click(add())
    expect(await screen.findByText(/already linked with this type/)).toBeInTheDocument()
    expect(screen.getByLabelText('note')).toHaveValue('In the old house')
    expect(add()).toBeEnabled()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('sends nothing when cancelled', async () => {
    const { sent } = stubApi()
    const onDone = renderForm()
    await pickSam()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onDone).toHaveBeenCalledOnce()
    expect(sent).toEqual([])
  })
})
