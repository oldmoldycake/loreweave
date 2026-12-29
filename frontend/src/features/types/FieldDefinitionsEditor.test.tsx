import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expectRefusedInDialog, jsonResponse, renderWithProviders } from '../../test/helpers'
import FieldDefinitionsEditor from './FieldDefinitionsEditor'
import { buildConfig } from './fieldConfig'

describe('buildConfig', () => {
  it('collects select options and typed defaults', () => {
    expect(
      buildConfig({
        fieldType: 'single_select',
        options: ' good, neutral ,evil, ',
        targetTypeId: '',
        defaultRaw: 'neutral',
      }),
    ).toEqual({ options: ['good', 'neutral', 'evil'], default: 'neutral' })
    expect(
      buildConfig({ fieldType: 'number', options: '', targetTypeId: '', defaultRaw: '42' }),
    ).toEqual({ default: 42 })
    expect(
      buildConfig({ fieldType: 'boolean', options: '', targetTypeId: '', defaultRaw: 'true' }),
    ).toEqual({ default: true })
    expect(
      buildConfig({
        fieldType: 'multi_select', options: 'a,b', targetTypeId: '', defaultRaw: 'a, b',
      }),
    ).toEqual({ options: ['a', 'b'], default: ['a', 'b'] })
  })

  it('sets the reference target and omits empty extras', () => {
    expect(
      buildConfig({ fieldType: 'reference', options: '', targetTypeId: 't-place', defaultRaw: '' }),
    ).toEqual({ target_entity_type_id: 't-place' })
    expect(
      buildConfig({ fieldType: 'text', options: 'ignored', targetTypeId: 'ignored', defaultRaw: '' }),
    ).toEqual({})
  })
})

const FIELDS = [
  {
    id: 'f-age', entity_type_id: 't-person', key: 'age', label: 'Age',
    field_type: 'number', config: {}, required: false, sort_order: 0,
    created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
  },
]

const TYPES = [
  { id: 't-person', key: 'person', name: 'Person', icon: 'user', color: '#3e5ba9',
    is_builtin: true, sort_order: 0 },
  { id: 't-place', key: 'place', name: 'Place', icon: 'map-pin', color: '#10b981',
    is_builtin: true, sort_order: 1 },
]

function stubApi({ fields = FIELDS as unknown[], refuseDelete = '' } = {}) {
  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const req = input instanceof Request ? input : null
    const url = String(req ? req.url : input)
    if (req?.method === 'POST')
      return jsonResponse({ ...FIELDS[0], id: 'f-new', key: 'alignment' }, 201)
    if (req?.method === 'PATCH') return jsonResponse({ ...FIELDS[0], required: true })
    if (req?.method === 'DELETE' && refuseDelete)
      return jsonResponse({ detail: refuseDelete }, 409)
    if (req?.method === 'DELETE') return new Response(null, { status: 204 })
    if (url.includes('/fields')) return jsonResponse(fields)
    if (url.includes('/entities/types')) return jsonResponse(TYPES)
    return jsonResponse([])
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('FieldDefinitionsEditor', () => {
  it('lists fields and creates one with select options', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(<FieldDefinitionsEditor worldId="w1" typeId="t-person" />)
    expect(await screen.findByDisplayValue('Age')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText(/new field label/i), 'Alignment')
    await userEvent.click(screen.getByLabelText(/field type/i))
    await userEvent.click(await screen.findByRole('option', { name: 'single select' }))
    await userEvent.type(screen.getByLabelText(/options/i), 'good,evil')
    await userEvent.click(screen.getByRole('button', { name: /add field/i }))

    const post = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'POST')
    expect(post).toBeDefined()
    expect(post!.url).toContain('/entities/types/t-person/fields')
    const body = await post!.clone().json()
    expect(body).toMatchObject({
      label: 'Alignment',
      field_type: 'single_select',
      config: { options: ['good', 'evil'] },
      required: false,
    })
  })

  it('updates and deletes a definition', async () => {
    const fetchMock = stubApi()
    vi.stubGlobal('fetch', fetchMock)
    renderWithProviders(<FieldDefinitionsEditor worldId="w1" typeId="t-person" />)
    await screen.findByDisplayValue('Age')

    await userEvent.click(screen.getByLabelText(/required at creation Age/i))
    await userEvent.click(screen.getByRole('button', { name: /save Age/i }))
    const patch = fetchMock.mock.calls
      .map((c) => c[0])
      .find((arg): arg is Request => arg instanceof Request && arg.method === 'PATCH')
    expect(patch).toBeDefined()
    expect(await patch!.clone().json()).toMatchObject({ required: true })

    await userEvent.click(screen.getByRole('button', { name: /delete Age/i }))
    const dialog = await screen.findByRole('alertdialog', { name: /Delete field Age\?/ })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(
      fetchMock.mock.calls.some(
        (c) => c[0] instanceof Request && c[0].method === 'DELETE' && c[0].url.includes('/f-age'),
      ),
    ).toBe(true)
  })

  it('says in the dialog why a field cannot be deleted', async () => {
    vi.stubGlobal('fetch', stubApi({ refuseDelete: 'Not this one' }))
    renderWithProviders(<FieldDefinitionsEditor worldId="w1" typeId="t-person" />)
    await expectRefusedInDialog(
      async () => userEvent.click(await screen.findByRole('button', { name: /delete Age/i })),
      'Delete', 'Not this one',
    )
  })
})
