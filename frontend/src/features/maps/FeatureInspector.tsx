/** Properties of the selected feature, per kind. Replaces PinEditor: a
 * region's fill, opacity, stroke, entity link, group and dates do not fit a
 * popover anchored to a polygon centroid — which was the whole argument for the
 * sidebar. PinPopover stays for VIEWING.
 *
 * Only changed fields are sent: MapFeatureUpdate is a partial-update schema and
 * the route re-validates "at least one anchor" against the merged result, so a
 * full resend would be both wasteful and easier to get wrong.
 *
 * What's typed here is saved when you move on to something else, too: naming
 * one road and drawing the next must not lose the name. */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  deleteMapFeatureMutation,
  listMapFeaturesQueryKey,
  updateMapFeatureMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { MapFeatureOut, MapFeatureUpdate } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Checkbox,
  ColorSwatchPicker,
  ConfirmDialog,
  ErrorText,
  Input,
  Label,
  SegmentedControl,
  Select,
  useToast,
} from '../../components/ui'
import type { CalendarDef } from '../calendars/engine'
import { plural } from '../calendars/plural'
import DateRangeFields from '../dates/DateRangeFields'
import {
  DATE_FIELD_ERROR,
  dateDraftFrom,
  dateDraftToPatch,
  datesAreValid,
  type DateRangeDraft,
} from '../dates/dates'
import { EntityPicker } from './EntityPicker'
import type { SidebarGroup } from './GroupTree'
import { defaultTextSize } from './geometry'
import { isDraftLabel, resolveColor, resolveFill, type GroupInfo } from './mapData'

const KIND_NAMES: Record<string, string> = {
  pin: 'Pin',
  region: 'Region',
  path: 'Line',
  label: 'Text',
}
const FILL_OPTIONS = [
  { value: 'band', label: 'Band' },
  { value: 'flat', label: 'Flat' },
  { value: 'none', label: 'None' },
]
const STROKE_OPTIONS = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
]

/** Number fields, with what the server accepts. Blank means "as it was". */
const NUMBERS = {
  opacity: { label: 'Fill opacity', min: 0, max: 1, step: 0.02 },
  width: { label: 'Line width', min: 0.5, max: 100, step: 0.5 },
  size: { label: 'Text size', min: 1, max: 1000, step: 1 },
  rotation: { label: 'Rotation', min: -360, max: 360, step: 1 },
} as const
type NumberField = keyof typeof NUMBERS

const HEX_COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i

type Form = {
  label: string
  entity: { id: string; name: string } | null
  targetMapId: string
  groupId: string
  hidden: boolean
  /** The feature's own colour. '' leaves it to its entity's type or group. */
  color: string
  fill: string
  stroke: string
  showLabel: boolean
  arrow: boolean
  dates: DateRangeDraft
} & Record<NumberField, string>

/** The form as the feature is now. Styles are what it RENDERS with, whether or
 * not they're stored: its own, then the group's, then the same defaults as
 * FeatureLayer. So the form agrees with the map, and picking what's already on
 * screen writes nothing. */
function formFrom(
  feature: MapFeatureOut,
  group: GroupInfo | undefined,
  mapSize: { width: number; height: number },
): Form {
  const style = (feature.style ?? {}) as Record<string, unknown>
  return {
    label: feature.label ?? '',
    entity: feature.entity ? { id: feature.entity.id, name: feature.entity.name } : null,
    targetMapId: feature.target_map?.id ?? '',
    groupId: feature.group_id ?? '',
    hidden: feature.hidden_from_public,
    color: typeof style.color === 'string' ? style.color : '',
    fill: resolveFill(style, group),
    stroke: String(style.stroke ?? 'solid'),
    showLabel: style.showLabel !== false,
    arrow: style.arrow === true,
    dates: dateDraftFrom(feature),
    opacity: String(style.opacity ?? 0.34),
    width: String(style.width ?? 3),
    size: String(style.size ?? defaultTextSize(mapSize.width, mapSize.height)),
    rotation: String(style.rotation ?? 0),
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** The feature changed while the form was open (saved here, moved, or its
 * group was deleted): take that over, except in the fields being edited. */
function rebase(form: Form, before: Form, now: Form): Form {
  const next: Record<string, unknown> = { ...now }
  for (const key of Object.keys(now) as (keyof Form)[]) {
    if (!same(form[key], before[key])) next[key] = form[key]
  }
  return next as Form
}

/** Which style fields there are for a kind. A region's opacity only does
 * something to a flat fill. */
function styleFields(kind: string, fill: string): (keyof Form)[] {
  if (kind === 'region')
    return ['color', 'fill', 'stroke', 'showLabel', ...(fill === 'flat' ? ['opacity' as const] : [])]
  if (kind === 'path') return ['color', 'width', 'arrow']
  if (kind === 'label') return ['color', 'size', 'rotation']
  return []
}

/** Why the form can't be saved, or null. */
function problemWith(form: Form, now: Form, fields: (keyof Form)[]): string | null {
  for (const field of Object.keys(NUMBERS) as NumberField[]) {
    if (!fields.includes(field) || form[field].trim() === '') continue
    const { label, min, max } = NUMBERS[field]
    const value = Number(form[field])
    if (!same(form[field], now[field]) && !(value >= min && value <= max))
      return `${label} has to be between ${min} and ${max}`
  }
  if (form.color !== '' && !HEX_COLOR.test(form.color)) return 'A colour looks like #3e5ba9'
  if (!datesAreValid(form.dates)) return DATE_FIELD_ERROR
  return null
}

/** Only what differs. */
function changesIn(form: Form, now: Form, feature: MapFeatureOut, fields: (keyof Form)[]) {
  const body: MapFeatureUpdate = {}
  const label = form.label.trim()
  if (label !== now.label) body.label = label === '' ? null : label
  if (form.entity?.id !== now.entity?.id) body.entity_id = form.entity?.id ?? null
  if (form.targetMapId !== now.targetMapId) body.target_map_id = form.targetMapId || null
  if (form.groupId !== now.groupId) body.group_id = form.groupId || null
  if (form.hidden !== now.hidden) body.hidden_from_public = form.hidden
  if (!same(form.dates, now.dates)) Object.assign(body, dateDraftToPatch(form.dates))

  // The API takes `style` as a whole, so start from what's stored.
  const style: Record<string, unknown> = { ...feature.style }
  let restyled = false
  for (const field of fields) {
    if (same(form[field], now[field])) continue
    if (field in NUMBERS) {
      if (String(form[field]).trim() === '') continue
      style[field] = Number(form[field])
    } else if (field === 'color' && form.color === '') delete style.color
    else style[field] = form[field]
    restyled = true
  }
  if (restyled) body.style = style
  return body
}

function cornerCount(feature: MapFeatureOut): number {
  const geometry = feature.geometry as { rings?: unknown[][]; pts?: unknown[] }
  if (geometry.rings) return geometry.rings.reduce((sum, ring) => sum + ring.length, 0)
  return geometry.pts?.length ?? 0
}

export function FeatureInspector({
  worldId,
  mapId,
  feature,
  mapSize,
  groups,
  otherMaps,
  calendar,
  group,
  typeColor,
  onDeleted,
}: {
  worldId: string
  mapId: string
  feature: MapFeatureOut
  /** Of the map's image, in pixels. */
  mapSize: { width: number; height: number }
  groups: SidebarGroup[]
  otherMaps: { id: string; name: string }[]
  calendar: CalendarDef | null
  group?: GroupInfo
  typeColor?: string | null
  onDeleted(): void
}) {
  const queryClient = useQueryClient()
  const toast = useToast()

  const now = formFrom(feature, group, mapSize)
  const [form, setForm] = useState(now)
  const [before, setBefore] = useState(now)
  if (!same(before, now)) {
    setBefore(now)
    setForm(rebase(form, before, now))
  }
  const set = (patch: Partial<Form>) => setForm((prev) => ({ ...prev, ...patch }))

  const [attempted, setAttempted] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const path = { world_id: worldId, map_id: mapId, feature_id: feature.id }

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listMapFeaturesQueryKey({ path: { world_id: worldId, map_id: mapId } }),
    })

  // Whether the inspector is still on screen, or closed by deleting.
  const stateRef = useRef<'open' | 'left' | 'deleted'>('open')
  const update = useMutation({
    ...updateMapFeatureMutation(),
    onSuccess: async () => {
      await invalidate()
      toast.success('Feature saved')
    },
    onError: (error) => {
      // While it's open, the reason is next to the button.
      if (stateRef.current === 'left') toast.error(errorDetail(error, 'Could not save feature'))
    },
  })
  const remove = useMutation({
    ...deleteMapFeatureMutation(),
    onSuccess: async () => {
      stateRef.current = 'deleted'
      await invalidate()
      toast.success('Feature removed')
      onDeleted()
    },
  })
  const busy = update.isPending || remove.isPending

  const fields = styleFields(feature.kind, form.fill)
  const body = changesIn(form, now, feature, fields)
  const dirty = Object.keys(body).length > 0
  const problem = problemWith(form, now, fields)

  function save() {
    setAttempted(true)
    if (!dirty || busy || problem !== null) return
    update.mutate({ path, body })
  }

  const leaveRef = useRef(() => {})
  leaveRef.current = () => {
    if (stateRef.current === 'deleted') return
    stateRef.current = 'left'
    if (!dirty || (update.isPending && same(update.variables?.body, body))) return
    if (problem === null) update.mutate({ path, body })
    else toast.error(`${now.label || 'That feature'} wasn't saved. ${problem}.`)
  }
  useEffect(() => {
    stateRef.current = 'open'
    return () => leaveRef.current()
  }, [])

  const onEnter = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) save()
  }

  /** Linked to something with a name of its own, a feature that never got one
   * goes by that. Unlinking gives it the old name back. */
  const nameFor = (linked: boolean) =>
    linked
      ? { label: isDraftLabel(form.label) ? '' : form.label }
      : { label: form.label === '' ? now.label : form.label }

  const numberField = (field: NumberField) => {
    const { label, min, max, step } = NUMBERS[field]
    const id = `${field}-${feature.id}`
    return (
      <div>
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          type="number"
          min={min}
          max={max}
          step={step}
          value={form[field]}
          onChange={(e) => set({ [field]: e.target.value })}
          onKeyDown={onEnter}
        />
      </div>
    )
  }

  const corners = cornerCount(feature)
  return (
    <div className="space-y-2 text-sm">
      {/* On top and always in view: the form is longer than most screens. */}
      <div className="sticky top-0 z-10 space-y-1.5 border-b border-hairline bg-surface pb-2">
        <p className="text-xs text-ink-muted">
          {KIND_NAMES[feature.kind] ?? feature.kind}
          {corners > 0 && ` · ${plural(corners, 'corner')}`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={save} disabled={busy || !dirty}>
            Save
          </Button>
          {dirty && (
            <Button size="sm" variant="ghost" onClick={() => setForm(now)} disabled={busy}>
              Undo
            </Button>
          )}
          <Button
            size="sm"
            variant="danger"
            className="ml-auto"
            onClick={() => setConfirmingDelete(true)}
            disabled={busy}
          >
            Delete
          </Button>
        </div>
        <ErrorText>
          {attempted && problem !== null
            ? problem
            : update.isError
              ? errorDetail(update.error, 'Could not save feature')
              : null}
        </ErrorText>
      </div>
      <Input
        aria-label="feature label"
        placeholder={feature.kind === 'label' ? 'text' : 'label (optional)'}
        value={form.label}
        onChange={(e) => set({ label: e.target.value })}
        onKeyDown={onEnter}
        // "New region" is only there to be replaced.
        onFocus={(e) => isDraftLabel(form.label) && e.target.select()}
      />
      <EntityPicker
        worldId={worldId}
        value={form.entity}
        onChange={(entity) => set({ entity, ...nameFor(entity !== null) })}
        disabled={busy}
      />
      {otherMaps.length > 0 && (
        <Select
          aria-label="link to map"
          items={[
            { value: '', label: 'No linked map' },
            ...otherMaps.map((m) => ({ value: m.id, label: m.name })),
          ]}
          value={form.targetMapId}
          onValueChange={(targetMapId) => set({ targetMapId, ...nameFor(targetMapId !== '') })}
        />
      )}
      <Select
        aria-label="group"
        items={[
          { value: '', label: 'Ungrouped' },
          ...groups.map((g) => ({ value: g.id, label: g.name })),
        ]}
        value={form.groupId}
        onValueChange={(groupId) => set({ groupId })}
      />
      {feature.kind !== 'pin' && (
        <div>
          <Label htmlFor={`color-${feature.id}`}>Feature colour</Label>
          <ColorSwatchPicker
            id={`color-${feature.id}`}
            value={form.color || (resolveColor({}, typeColor ?? null, group) ?? '')}
            onChange={(color) => set({ color })}
          />
          {form.color !== '' && (
            <Button size="sm" variant="ghost" onClick={() => set({ color: '' })}>
              Use the default colour
            </Button>
          )}
        </div>
      )}
      {feature.kind === 'region' && (
        <>
          <SegmentedControl
            aria-label="region fill"
            options={FILL_OPTIONS}
            value={form.fill}
            onValueChange={(fill) => set({ fill })}
          />
          <SegmentedControl
            aria-label="border style"
            options={STROKE_OPTIONS}
            value={form.stroke}
            onValueChange={(stroke) => set({ stroke })}
          />
          {form.fill === 'flat' && numberField('opacity')}
          <Checkbox
            label="Show label"
            checked={form.showLabel}
            onCheckedChange={(showLabel) => set({ showLabel })}
          />
        </>
      )}
      {feature.kind === 'path' && (
        <>
          {numberField('width')}
          <Checkbox label="Arrow" checked={form.arrow} onCheckedChange={(arrow) => set({ arrow })} />
        </>
      )}
      {feature.kind === 'label' && (
        <>
          {numberField('size')}
          {numberField('rotation')}
        </>
      )}
      <DateRangeFields
        dates={form.dates}
        onChange={(dates) => set({ dates })}
        calendar={calendar}
        hint="When this is on the map, first and last year included. Leave a side blank if it was always there, or still is."
      />
      <Checkbox
        label="Hidden from public"
        checked={form.hidden}
        onCheckedChange={(hidden) => set({ hidden })}
      />
      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={(open) => {
          setConfirmingDelete(open)
          remove.reset()
        }}
        title="Delete this feature?"
        confirmLabel="Delete feature"
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate({ path })}
      >
        <ErrorText>
          {remove.isError ? errorDetail(remove.error, 'Could not delete feature') : null}
        </ErrorText>
      </ConfirmDialog>
    </div>
  )
}
