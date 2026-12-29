/** Properties of the selected feature, per kind. Replaces PinEditor: a
 * region's fill, opacity, stroke, entity link, group and dates do not fit a
 * popover anchored to a polygon centroid — which was the whole argument for the
 * sidebar. PinPopover stays for VIEWING.
 *
 * Only changed fields are sent: MapFeatureUpdate is a partial-update schema and
 * the route re-validates "at least one anchor" against the merged result, so a
 * full resend would be both wasteful and easier to get wrong. */

import { useState } from 'react'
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
import DateRangeFields from '../dates/DateRangeFields'
import { DATE_FIELD_ERROR, dateDraftFrom, dateDraftToPatch, datesAreValid } from '../dates/dates'
import { EntityPicker } from './EntityPicker'
import type { SidebarGroup } from './GroupTree'
import { resolveColor, resolveFill, type GroupInfo } from './mapData'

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

/** The values a feature renders with when its style says nothing — the same
 * numbers FeatureLayer falls back to. They double as the diff baseline, so an
 * untouched inspector sends no `style` at all rather than writing every
 * default into a previously empty object. */
const STYLE_DEFAULTS: Record<string, unknown> = {
  fill: 'band',
  stroke: 'solid',
  opacity: 0.34,
  showLabel: true,
  width: 3,
  arrow: false,
  size: 15,
  rotation: 0,
}

/** An emptied <input type="number"> reports '' and Number('') is 0 — which the
 * backend rejects for width/size and, worse, ACCEPTS for opacity, silently
 * saving an invisible region. A blank field means "unchanged", so fall back to
 * the baseline and let the diff drop it. */
function numberOrBaseline(raw: string, fallback: unknown): unknown {
  if (raw.trim() === '') return fallback
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}

function vertexCount(feature: MapFeatureOut): number {
  const geometry = feature.geometry as { rings?: unknown[][]; pts?: unknown[] }
  if (geometry.rings) return geometry.rings.reduce((sum, ring) => sum + ring.length, 0)
  if (geometry.pts) return geometry.pts.length
  return 0
}

export function FeatureInspector({
  worldId,
  mapId,
  feature,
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
  groups: SidebarGroup[]
  otherMaps: { id: string; name: string }[]
  calendar: CalendarDef | null
  group?: GroupInfo
  typeColor?: string | null
  onDeleted(): void
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const style = (feature.style ?? {}) as Record<string, unknown>
  /** The value this feature RENDERS with — style, then the group, then the
   * shared default. It is both the form's initial value and its diff baseline,
   * so the control agrees with the map and re-picking what is already on screen
   * writes nothing. Seeding from STYLE_DEFAULTS alone did the opposite on both
   * counts for every grouped feature. */
  const baseline = (key: string) => {
    if (key === 'fill') return resolveFill(style, group)
    return style[key] ?? STYLE_DEFAULTS[key]
  }
  const effectiveColor = resolveColor(style, typeColor ?? null, group)

  const [label, setLabel] = useState(feature.label ?? '')
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(
    feature.entity ? { id: feature.entity.id, name: feature.entity.name } : null,
  )
  const [targetMapId, setTargetMapId] = useState<string | null>(feature.target_map?.id ?? null)
  const [groupId, setGroupId] = useState<string | null>(feature.group_id ?? null)
  const [hidden, setHidden] = useState(feature.hidden_from_public)
  const [color, setColor] = useState(effectiveColor ?? '#c94f4f')
  const [colorSet, setColorSet] = useState(typeof style.color === 'string')
  const [fill, setFill] = useState(String(baseline('fill')))
  const [stroke, setStroke] = useState(String(baseline('stroke')))
  const [opacity, setOpacity] = useState(String(baseline('opacity')))
  const [showLabel, setShowLabel] = useState(baseline('showLabel') !== false)
  const [width, setWidth] = useState(String(baseline('width')))
  const [arrow, setArrow] = useState(baseline('arrow') === true)
  const [size, setSize] = useState(String(baseline('size')))
  const [rotation, setRotation] = useState(String(baseline('rotation')))
  const [dates, setDates] = useState(() => dateDraftFrom(feature))
  const [dateError, setDateError] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listMapFeaturesQueryKey({ path: { world_id: worldId, map_id: mapId } }),
    })

  const update = useMutation({
    ...updateMapFeatureMutation(),
    onSuccess: async () => {
      await invalidate()
      toast.success('Feature saved')
    },
  })
  const remove = useMutation({
    ...deleteMapFeatureMutation(),
    onSuccess: async () => {
      await invalidate()
      toast.success('Feature removed')
      onDeleted()
    },
  })
  const busy = update.isPending || remove.isPending

  function nextStyle(): Record<string, unknown> {
    const candidate: Record<string, unknown> = {}
    if (colorSet) candidate.color = color
    if (feature.kind === 'region') {
      candidate.fill = fill
      candidate.stroke = stroke
      candidate.opacity = numberOrBaseline(opacity, baseline('opacity'))
      candidate.showLabel = showLabel
    } else if (feature.kind === 'path') {
      candidate.width = numberOrBaseline(width, baseline('width'))
      candidate.arrow = arrow
    } else if (feature.kind === 'label') {
      candidate.size = numberOrBaseline(size, baseline('size'))
      candidate.rotation = numberOrBaseline(rotation, baseline('rotation'))
    }
    // Drop keys still sitting at the value the form opened with — a field the
    // user never touched is not a change, whether or not it was stored.
    const changed: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(candidate)) {
      if (JSON.stringify(value) !== JSON.stringify(baseline(key))) changed[key] = value
    }
    return changed
  }

  function save() {
    const trimmed = label.trim() === '' ? null : label.trim()
    const body: MapFeatureUpdate = {}
    if (trimmed !== (feature.label ?? null)) body.label = trimmed
    if ((picked?.id ?? null) !== (feature.entity?.id ?? null)) body.entity_id = picked?.id ?? null
    if (targetMapId !== (feature.target_map?.id ?? null)) body.target_map_id = targetMapId
    if (groupId !== (feature.group_id ?? null)) body.group_id = groupId
    if (hidden !== feature.hidden_from_public) body.hidden_from_public = hidden
    if (!datesAreValid(dates)) {
      setDateError(DATE_FIELD_ERROR)
      return
    }
    setDateError(null)
    if (JSON.stringify(dates) !== JSON.stringify(dateDraftFrom(feature)))
      Object.assign(body, dateDraftToPatch(dates))
    const styleChanges = nextStyle()
    // The API takes `style` wholesale, so a partial diff must be merged onto
    // what is already stored.
    if (Object.keys(styleChanges).length > 0) body.style = { ...style, ...styleChanges }
    if (Object.keys(body).length === 0) return
    update.mutate({ path: { world_id: worldId, map_id: mapId, feature_id: feature.id }, body })
  }

  return (
    <div className="space-y-2 text-sm">
      <p className="text-xs text-ink-muted">
        {KIND_NAMES[feature.kind] ?? feature.kind}
        {feature.kind !== 'pin' && feature.kind !== 'label' && ` · ${vertexCount(feature)} vertices`}
      </p>
      <Input
        aria-label="feature label"
        placeholder={feature.kind === 'label' ? 'text' : 'label (optional)'}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <EntityPicker worldId={worldId} value={picked} onChange={setPicked} disabled={busy} />
      {otherMaps.length > 0 && (
        <Select
          aria-label="link to map"
          items={[
            { value: '', label: 'No linked map' },
            ...otherMaps.map((m) => ({ value: m.id, label: m.name })),
          ]}
          value={targetMapId ?? ''}
          onValueChange={(v) => setTargetMapId(v === '' ? null : v)}
        />
      )}
      <Select
        aria-label="group"
        items={[
          { value: '', label: 'Ungrouped' },
          ...groups.map((g) => ({ value: g.id, label: g.name })),
        ]}
        value={groupId ?? ''}
        onValueChange={(v) => setGroupId(v === '' ? null : v)}
      />
      {feature.kind !== 'pin' && (
        <div>
          <Label htmlFor={`color-${feature.id}`}>Feature colour</Label>
          <ColorSwatchPicker
            id={`color-${feature.id}`}
            value={color}
            onChange={(hex) => {
              setColor(hex)
              setColorSet(true)
            }}
          />
        </div>
      )}
      {feature.kind === 'region' && (
        <>
          <SegmentedControl
            aria-label="region fill"
            options={FILL_OPTIONS}
            value={fill}
            onValueChange={setFill}
          />
          <SegmentedControl
            aria-label="border style"
            options={STROKE_OPTIONS}
            value={stroke}
            onValueChange={setStroke}
          />
          <Input
            aria-label="fill opacity"
            type="number"
            min={0}
            max={1}
            step={0.02}
            value={opacity}
            onChange={(e) => setOpacity(e.target.value)}
          />
          <Checkbox label="Show label" checked={showLabel} onCheckedChange={setShowLabel} />
        </>
      )}
      {feature.kind === 'path' && (
        <>
          <Input
            aria-label="line width"
            type="number"
            min={0.5}
            max={20}
            step={0.5}
            value={width}
            onChange={(e) => setWidth(e.target.value)}
          />
          <Checkbox label="Arrow" checked={arrow} onCheckedChange={setArrow} />
        </>
      )}
      {feature.kind === 'label' && (
        <>
          <Input
            aria-label="text size"
            type="number"
            min={6}
            max={80}
            step={1}
            value={size}
            onChange={(e) => setSize(e.target.value)}
          />
          <Input
            aria-label="rotation"
            type="number"
            min={-360}
            max={360}
            step={1}
            value={rotation}
            onChange={(e) => setRotation(e.target.value)}
          />
        </>
      )}
      <DateRangeFields
        dates={dates}
        onChange={setDates}
        calendar={calendar}
        hint="When this is on the map, first and last year included. Leave a side blank if it was always there, or still is."
      />
      <Checkbox label="Hidden from public" checked={hidden} onCheckedChange={setHidden} />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={save} disabled={busy}>
          Save
        </Button>
        <Button
          size="sm"
          variant="danger"
          onClick={() => setConfirmingDelete(true)}
          disabled={busy}
        >
          Delete
        </Button>
      </div>
      <ErrorText>
        {dateError ?? (update.isError ? errorDetail(update.error, 'Could not save feature') : null)}
      </ErrorText>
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
        onConfirm={() =>
          remove.mutate({ path: { world_id: worldId, map_id: mapId, feature_id: feature.id } })
        }
      >
        <ErrorText>
          {remove.isError ? errorDetail(remove.error, 'Could not delete feature') : null}
        </ErrorText>
      </ConfirmDialog>
    </div>
  )
}
