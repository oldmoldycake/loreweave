import { afterEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FieldDefinitionOut } from '../../api/generated/types.gen'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import CustomFieldInputs from './CustomFieldInputs'
import type { FieldDraft } from './fieldValues'

const DEF = (
  id: string, label: string, field_type: FieldDefinitionOut['field_type'],
  extra: Partial<FieldDefinitionOut> = {},
): FieldDefinitionOut => ({
  id, entity_type_id: 't-person', key: id, label, field_type,
  config: {}, required: false, sort_order: 0,
  created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
  ...extra,
})

const DEFS = [
  DEF('f-title', 'Title', 'text'),
  DEF('f-hymn', 'Hymn', 'markdown'),
  DEF('f-age', 'Age', 'number', { required: true }),
  DEF('f-alive', 'Alive', 'boolean'),
  DEF('f-born', 'Born on', 'date'),
  DEF('f-align', 'Alignment', 'single_select', { config: { options: ['good', 'evil'] } }),
  DEF('f-epi', 'Epithets', 'multi_select', { config: { options: ['brave', 'kind'] } }),
  DEF('f-home', 'Hometown', 'reference'),
]

const NUMBER_DEF = DEF('f-age', 'Age', 'number')

function Harness() {
  const [draft, setDraft] = useState<FieldDraft>({})
  return (
    <>
      <CustomFieldInputs
        worldId="w1"
        definitions={DEFS}
        draft={draft}
        onChange={(id, value) => setDraft((d) => ({ ...d, [id]: value }))}
      />
      <output data-testid="draft">{JSON.stringify(draft)}</output>
    </>
  )
}

function stubApi() {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/search'))
      return jsonResponse([
        { id: 'e-shire', name: 'The Shire', slug: 'the-shire',
          entity_type_id: 't-place', rank: 1, snippet: '' },
      ])
    return jsonResponse({})
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('CustomFieldInputs', () => {
  it('renders one control per kind and marks required fields', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderWithProviders(<Harness />)
    expect(screen.getByLabelText('Title')).toBeInTheDocument()
    expect(screen.getByLabelText('Hymn')).toBeInTheDocument()
    expect(screen.getByLabelText('Age *')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Alive' })).toBeInTheDocument()
    expect(screen.getByLabelText('Born on')).toBeInTheDocument()
    expect(screen.getByLabelText('Alignment')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'brave' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/find an entity/i)).toBeInTheDocument()
  })

  it('coerces values per kind into the draft', async () => {
    vi.stubGlobal('fetch', stubApi())
    renderWithProviders(<Harness />)
    await userEvent.type(screen.getByLabelText('Age *'), '33')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Alive' }))
    await userEvent.click(screen.getByLabelText('Alignment'))
    await userEvent.click(await screen.findByRole('option', { name: 'good' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'brave' }))
    await userEvent.type(screen.getByPlaceholderText(/find an entity/i), 'Sh')
    await userEvent.click(await screen.findByRole('button', { name: 'The Shire' }))

    const draft = JSON.parse(screen.getByTestId('draft').textContent!)
    expect(draft).toMatchObject({
      'f-age': 33,
      'f-alive': true,
      'f-align': 'good',
      'f-epi': ['brave'],
      'f-home': 'e-shire',
    })
  })

  it('renders the picked reference as a Chip, removable via its derived aria-label', async () => {
    // stubApi() returns {} for the picked-entity GET (only /search is
    // stubbed with a real payload), so the pill's label stays the existing
    // '…' loading fallback — this test only exercises the Chip/onRemove
    // wiring, not the label fetch.
    vi.stubGlobal('fetch', stubApi())
    renderWithProviders(<Harness />)
    await userEvent.type(screen.getByPlaceholderText(/find an entity/i), 'Sh')
    await userEvent.click(await screen.findByRole('button', { name: 'The Shire' }))

    const removeBtn = await screen.findByRole('button', { name: 'Remove …' })
    expect(JSON.parse(screen.getByTestId('draft').textContent!)['f-home']).toBe('e-shire')

    await userEvent.click(removeBtn)
    expect(JSON.parse(screen.getByTestId('draft').textContent!)['f-home']).toBe('')
    // Back to the search input once cleared.
    expect(screen.getByPlaceholderText(/find an entity/i)).toBeInTheDocument()
  })

  it('says what is wrong with a number, at the field', () => {
    render(
      <CustomFieldInputs
        worldId="w1"
        definitions={[NUMBER_DEF, DEF('f-height', 'Height', 'number')]}
        draft={{ 'f-age': '1e400', 'f-height': 3 }}
        onChange={vi.fn()}
        notNumbers="Only numbers, please"
      />,
    )
    expect(screen.getByLabelText('Age')).toHaveAccessibleDescription('Only numbers, please')
    expect(screen.getByLabelText('Height')).toBeValid()
    expect(screen.getAllByText('Only numbers, please')).toHaveLength(1)
  })

  it('treats badInput (Firefox letters-in-number) as invalid, not as a clear', () => {
    const onChange = vi.fn()
    render(
      <CustomFieldInputs
        worldId="w1"
        definitions={[NUMBER_DEF]}
        draft={{ [NUMBER_DEF.id]: 42 }}
        onChange={onChange}
      />,
    )
    const input = screen.getByLabelText('Age') as HTMLInputElement
    // Firefox reports letters typed into type=number as value '' + badInput.
    Object.defineProperty(input, 'validity', { value: { badInput: true } })
    fireEvent.change(input, { target: { value: '' } })
    expect(onChange).toHaveBeenCalledWith(NUMBER_DEF.id, 'invalid')
  })
})
