import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { expectRefusedInDialog, jsonResponse, renderWithProviders } from '../../test/helpers'
import type { CalendarDef } from '../calendars/engine'
import { DATE_FIELD_ERROR } from '../dates/dates'
import { FeatureInspector } from './FeatureInspector'

const GROUPS = [
  {
    id: 'g1',
    name: 'Political',
    color: '#c94f4f',
    fill: 'band' as const,
    hidden_from_public: false,
  },
]

const CALENDAR: CalendarDef = {
  anchor_day_offset: 0,
  epoch_weekday: 0,
  eras: [
    { id: 'be', position: 0, name: 'Before', abbreviation: 'BE', year_count: null, counts_backward: true },
    { id: 'ce', position: 1, name: 'Common', abbreviation: 'CE', year_count: null, counts_backward: false },
  ],
  months: [
    { position: 0, name: 'First', day_count: 31, is_intercalary: false },
    { position: 1, name: 'Second', day_count: 31, is_intercalary: false },
  ],
  weekdays: [],
  leap_rules: [],
}

const feature = (over: Record<string, unknown> = {}) => ({
  id: 'f1',
  map_id: 'm1',
  kind: 'region',
  group_id: null,
  label: 'Valdric',
  geometry: {
    rings: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
      ],
    ],
  },
  style: {},
  sort_order: 0,
  hidden_from_public: false,
  entity: null,
  target_map: null,
  ...over,
})

function renderInspector(over: Record<string, unknown> = {}, props = {}) {
  const onDeleted = vi.fn()
  const utils = renderWithProviders(
    <FeatureInspector
      worldId="w1"
      mapId="m1"
      feature={feature(over) as never}
      groups={GROUPS}
      otherMaps={[{ id: 'm2', name: 'City' }]}
      calendar={CALENDAR}
      onDeleted={onDeleted}
      {...props}
    />,
  )
  return { onDeleted, ...utils }
}

/** The generated client calls `fetch(new Request(...))` — assertions read the
 * Request, as everywhere else in the suite. */
function lastRequest(method: string): Request | undefined {
  return (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls
    .map((c) => c[0])
    .findLast((arg): arg is Request => arg instanceof Request && arg.method === method)
}

async function patchBody(): Promise<unknown> {
  await waitFor(() => expect(lastRequest('PATCH')).toBeDefined())
  return await lastRequest('PATCH')!.clone().json()
}

/** `waitFor(() => expect(x).toBeUndefined())` proves nothing when a mutation
 * really did fire: its first synchronous check can pass before the mutation's
 * fetch call — dispatched a microtask later — ever lands, so it resolves
 * before there is anything to see. Elsewhere in this file that idiom is safe
 * because `save()` returns before calling `mutate` at all when nothing
 * changed. Here the buggy code under test *does* call `mutate`, so proving
 * its absence needs an actual turn of the event loop first. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

afterEach(() => vi.unstubAllGlobals())

describe('FeatureInspector', () => {
  beforeEach(() =>
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({}))),
    ),
  )

  it('names the selected kind and shows the vertex count for a region', () => {
    renderInspector()
    expect(screen.getByText(/region/i)).toBeInTheDocument()
    expect(screen.getByText(/3 vertices/i)).toBeInTheDocument()
  })

  it('offers region style fields', () => {
    renderInspector()
    expect(screen.getByLabelText(/region fill/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/border style/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/fill opacity/i)).toBeInTheDocument()
    // Checkbox's visible label wraps its control, so the text matches both
    // elements — the suite queries these by role (see MapViewerPage.test.tsx).
    expect(screen.getByRole('checkbox', { name: /show label/i })).toBeInTheDocument()
  })

  it('offers path style fields, not region ones', () => {
    renderInspector({
      kind: 'path',
      geometry: {
        pts: [
          [0, 0],
          [1, 1],
        ],
      },
    })
    expect(screen.getByLabelText(/line width/i)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /arrow/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/region fill/i)).not.toBeInTheDocument()
  })

  it('offers label style fields', () => {
    renderInspector({ kind: 'label', geometry: { x: 0.5, y: 0.5 }, label: 'The Waste' })
    expect(screen.getByLabelText(/text size/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/rotation/i)).toBeInTheDocument()
  })

  it('offers no style fields at all for a pin — its colour comes from its type', () => {
    renderInspector({ kind: 'pin', geometry: { x: 0.5, y: 0.5 } })
    expect(screen.queryByLabelText(/feature colour/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/region fill/i)).not.toBeInTheDocument()
  })

  it('sends only what changed', async () => {
    renderInspector()
    fireEvent.change(screen.getByLabelText(/feature label/i), {
      target: { value: 'Valdric Empire' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(lastRequest('PATCH')).toBeDefined())
    expect(lastRequest('PATCH')!.url).toContain('/maps/m1/features/f1')
    expect(await patchBody()).toEqual({ label: 'Valdric Empire' })
  })

  it('folds style edits into one style object', async () => {
    renderInspector()
    fireEvent.click(screen.getByRole('button', { name: /^flat$/i }))
    fireEvent.click(screen.getByRole('button', { name: /^dashed$/i }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(await patchBody()).toEqual({ style: { fill: 'flat', stroke: 'dashed' } })
  })

  it('assigns a group', async () => {
    renderInspector()
    await userEvent.click(screen.getByRole('combobox', { name: 'group' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Political' }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(await patchBody()).toEqual({ group_id: 'g1' })
  })

  it('clears a group back to ungrouped with an explicit null', async () => {
    renderInspector({ group_id: 'g1' })
    await userEvent.click(screen.getByRole('combobox', { name: 'group' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Ungrouped' }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(await patchBody()).toEqual({ group_id: null })
  })

  it('clears an entity link with an explicit null', async () => {
    renderInspector({
      entity: {
        id: 'e1',
        name: 'Valdric',
        slug: 'v',
        entity_type_id: 't1',
        summary: '',
        portrait_media_id: null,
        portrait_thumb_ready: false,
      },
    })
    fireEvent.click(screen.getByRole('button', { name: /clear entity/i }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(await patchBody()).toEqual({ entity_id: null })
  })

  it('toggles the publishing flag', async () => {
    renderInspector()
    fireEvent.click(screen.getByRole('checkbox', { name: /hidden from public/i }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(await patchBody()).toEqual({ hidden_from_public: true })
  })

  it('sends nothing when nothing changed', async () => {
    renderInspector()
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(lastRequest('PATCH')).toBeUndefined())
  })

  it('deletes behind a confirmation', async () => {
    const { onDeleted } = renderInspector()
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }))
    fireEvent.click(screen.getByRole('button', { name: /delete feature/i }))
    await waitFor(() => expect(lastRequest('DELETE')).toBeDefined())
    expect(lastRequest('DELETE')!.url).toContain('/features/f1')
    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
  })

  it('says in the dialog why a feature cannot be deleted', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ detail: 'Not this one' }, 409)))
    const { onDeleted } = renderInspector()
    await expectRefusedInDialog(
      () => fireEvent.click(screen.getByRole('button', { name: /^delete$/i })),
      'Delete feature', 'Not this one',
    )
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('saves the dates, and only when they changed', async () => {
    renderInspector({ start_era_id: 'ce', start_year: 200, start_month: null, start_day: null })
    const from = within(screen.getByRole('group', { name: 'From' }))
    const to = within(screen.getByRole('group', { name: 'To' }))
    expect(from.getByLabelText('Year')).toHaveValue('200')

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await settle()
    expect(lastRequest('PATCH')).toBeUndefined()

    fireEvent.change(from.getByLabelText('Year'), { target: { value: '250' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(await patchBody()).toEqual({
      ...{ start_era_id: 'ce', start_year: 250, start_month: null, start_day: null },
      ...{ end_era_id: null, end_year: null, end_month: null, end_day: null },
    })
    expect(to.getByLabelText('Year')).toHaveValue('')
  })

  it('refuses a date that is not a number', async () => {
    renderInspector({ start_era_id: 'ce', start_year: 200, start_month: 2, start_day: 3 })
    const from = within(screen.getByRole('group', { name: 'From' }))
    fireEvent.change(from.getByLabelText('Day'), { target: { value: 'third' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    // Next to the field, and next to the button.
    expect(screen.getAllByText(DATE_FIELD_ERROR)).toHaveLength(2)
    await settle()
    expect(lastRequest('PATCH')).toBeUndefined()
  })

  it('shows the group fill a region actually renders with, and saving it writes nothing', async () => {
    renderInspector(
      { style: {}, group_id: 'g1' },
      { group: { name: 'Political', color: '#123456', fill: 'none' as const } },
    )
    // the control agrees with the map: outline-only, not the bare 'band' default
    expect(screen.getByRole('button', { name: 'None', pressed: true })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(lastRequest('PATCH')).toBeUndefined()) // nothing changed

    fireEvent.click(screen.getByRole('button', { name: 'Band' }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(await patchBody()).toEqual({ style: { fill: 'band' } })
  })

  it('treats an emptied number field as untouched, not as zero', async () => {
    renderInspector({ style: { opacity: 0.5 } })
    await userEvent.clear(screen.getByLabelText(/fill opacity/i))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await settle()
    expect(lastRequest('PATCH')).toBeUndefined()
  })

  it('rejects a blanked width rather than sending 0', async () => {
    renderInspector({
      kind: 'path',
      geometry: {
        pts: [
          [0, 0],
          [1, 1],
        ],
      },
      style: { width: 3 },
    })
    await userEvent.clear(screen.getByLabelText(/line width/i))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await settle()
    expect(lastRequest('PATCH')).toBeUndefined()
  })
})
