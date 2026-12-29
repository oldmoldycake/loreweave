import { useState } from 'react'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { expectRefusedInDialog, jsonResponse, renderWithProviders } from '../../test/helpers'
import type { CalendarDef } from '../calendars/engine'
import type { MapFeatureOut } from '../../api/generated/types.gen'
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
      mapSize={{ width: 1000, height: 500 }}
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

  it('names the selected kind and shows how many corners a region has', () => {
    renderInspector()
    expect(screen.getByText(/region/i)).toBeInTheDocument()
    expect(screen.getByText(/3 corners/i)).toBeInTheDocument()
  })

  it('offers region style fields', () => {
    renderInspector()
    expect(screen.getByLabelText(/region fill/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/border style/i)).toBeInTheDocument()
    // Only a flat fill has an opacity to set.
    expect(screen.queryByLabelText('Fill opacity')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Flat' }))
    expect(screen.getByLabelText('Fill opacity')).toBeInTheDocument()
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
    expect(screen.getByRole('button', { name: /^save$/i })).toBeDisabled()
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
    renderInspector({ style: { fill: 'flat', opacity: 0.5 } })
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

  it('saves on Enter in the name', async () => {
    renderInspector()
    const name = screen.getByLabelText('feature label')
    fireEvent.change(name, { target: { value: 'The Vale' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    expect(await patchBody()).toEqual({ label: 'The Vale' })
  })

  it('takes back what was typed', async () => {
    renderInspector()
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('feature label'), { target: { value: 'Oops' } })
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByLabelText('feature label')).toHaveValue('Valdric')
    expect(screen.getByRole('button', { name: /^save$/i })).toBeDisabled()
  })

  describe('its name', () => {
    const entity = { id: 'e1', name: 'Harrowmere' }
    async function link() {
      vi.stubGlobal('fetch', vi.fn(async (input: Request) =>
        jsonResponse(input.url.includes('/search') ? [entity] : {}),
      ))
      await userEvent.type(screen.getByLabelText('find an entity'), 'Harrow')
      await userEvent.click(await screen.findByRole('button', { name: 'Harrowmere' }))
    }

    it("makes way for the entity's when it never got one", async () => {
      renderInspector({ label: 'New region' })
      await link()
      expect(screen.getByLabelText('feature label')).toHaveValue('')
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
      expect(await patchBody()).toEqual({ label: null, entity_id: 'e1' })
    })

    it('comes back when the entity is taken off again', async () => {
      renderInspector({ label: 'New region' })
      await link()
      fireEvent.click(screen.getByRole('button', { name: /clear entity/i }))
      expect(screen.getByLabelText('feature label')).toHaveValue('New region')
    })

    it('stays when someone chose it', async () => {
      renderInspector({ label: 'The Vale' })
      await link()
      expect(screen.getByLabelText('feature label')).toHaveValue('The Vale')
    })
  })

  describe('its colour', () => {
    it("shows none while it has none, and doesn't make one up", () => {
      renderInspector()
      expect(screen.queryByLabelText('Custom hex color')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /default colour/i })).not.toBeInTheDocument()
    })

    it('can go back to the default', async () => {
      renderInspector({ style: { color: '#123456', stroke: 'dashed' } })
      fireEvent.click(screen.getByRole('button', { name: /use the default colour/i }))
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
      expect(await patchBody()).toEqual({ style: { stroke: 'dashed' } })
    })

    it('has to be a whole colour code', async () => {
      renderInspector({ style: { color: '#123456' } })
      fireEvent.change(screen.getByLabelText('Custom hex color'), { target: { value: '#12' } })
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
      expect(screen.getByText('A colour looks like #3e5ba9')).toBeInTheDocument()
      await settle()
      expect(lastRequest('PATCH')).toBeUndefined()
    })
  })

  it('says which number is out of range', async () => {
    renderInspector({ kind: 'label', geometry: { x: 0.5, y: 0.5 } }, { mapSize: { width: 4000, height: 900 } })
    const size = screen.getByLabelText('Text size')
    expect(size).toHaveValue(60) // what it's drawn at on a map this size
    fireEvent.change(size, { target: { value: '2000' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(screen.getByText('Text size has to be between 1 and 1000')).toBeInTheDocument()
    await settle()
    expect(lastRequest('PATCH')).toBeUndefined()

    fireEvent.change(size, { target: { value: '120' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(await patchBody()).toEqual({ style: { size: 120 } })
  })

  describe('left with something unsaved', () => {
    it('saves it', async () => {
      const { unmount } = renderInspector({ label: 'New line' })
      fireEvent.change(screen.getByLabelText('feature label'), { target: { value: 'North road' } })
      unmount()
      expect(await patchBody()).toEqual({ label: 'North road' })
    })

    it('sends nothing without changes, or after deleting', async () => {
      const first = renderInspector()
      first.unmount()
      const { onDeleted, unmount } = renderInspector()
      fireEvent.change(screen.getByLabelText('feature label'), { target: { value: 'Gone' } })
      fireEvent.click(screen.getByRole('button', { name: /^delete$/i }))
      fireEvent.click(screen.getByRole('button', { name: /delete feature/i }))
      await waitFor(() => expect(onDeleted).toHaveBeenCalled())
      unmount()
      await settle()
      expect(lastRequest('PATCH')).toBeUndefined()
    })

    /** The inspector, with a button that puts it away. */
    function Closable({ of }: { of: MapFeatureOut }) {
      const [open, setOpen] = useState(true)
      return (
        <>
          {open && (
            <FeatureInspector worldId="w1" mapId="m1" feature={of} mapSize={{ width: 1000, height: 500 }}
              groups={GROUPS} otherMaps={[]} calendar={CALENDAR} onDeleted={() => {}} />
          )}
          <button onClick={() => setOpen(false)}>leave</button>
        </>
      )
    }

    it('says so when that fails', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ detail: 'Dates are out of order' }, 422)))
      renderWithProviders(<Closable of={feature() as never} />)
      fireEvent.change(screen.getByLabelText('feature label'), { target: { value: 'X' } })
      fireEvent.click(screen.getByRole('button', { name: 'leave' }))
      expect(await screen.findByText('Dates are out of order')).toBeInTheDocument()
    })

    it("says so when it can't be saved at all", async () => {
      renderWithProviders(<Closable of={feature({ start_year: 200 }) as never} />)
      const from = within(screen.getByRole('group', { name: 'From' }))
      fireEvent.change(from.getByLabelText('Year'), { target: { value: 'soon' } })
      fireEvent.click(screen.getByRole('button', { name: 'leave' }))
      expect(await screen.findByText(`Valdric wasn't saved. ${DATE_FIELD_ERROR}.`)).toBeInTheDocument()
      expect(lastRequest('PATCH')).toBeUndefined()
    })

    it("doesn't undo what changed meanwhile: a secret feature stays secret", async () => {
      // Deleting a secret group makes its features secret themselves, right
      // under the open form.
      function Host() {
        const [current, setCurrent] = useState(feature({ group_id: 'g1' }))
        return (
          <>
            <Closable of={current as never} />
            <button onClick={() => setCurrent(feature({ group_id: null, hidden_from_public: true }))}>
              delete the group
            </button>
          </>
        )
      }
      renderWithProviders(<Host />)
      fireEvent.change(screen.getByLabelText('feature label'), { target: { value: 'The Vale' } })
      fireEvent.click(screen.getByRole('button', { name: 'delete the group' }))
      expect(screen.getByRole('checkbox', { name: /hidden from public/i })).toBeChecked()
      expect(screen.getByLabelText('feature label')).toHaveValue('The Vale')
      fireEvent.click(screen.getByRole('button', { name: 'leave' }))
      expect(await patchBody()).toEqual({ label: 'The Vale' })
    })
  })
})
