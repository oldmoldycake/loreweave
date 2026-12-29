/** The map's legend, and the deterministic path to any feature the canvas makes
 * awkward to click. Groups are WORLD-scoped (spec decision 9), but a map's tree
 * lists only the groups that actually have features on it — otherwise every
 * nested city map would inherit the overworld's whole legend. The others are
 * one click away, to rename or delete them.
 *
 * Visibility toggling is LOCAL and ephemeral: it is a viewing aid, not a stored
 * property. `hidden_from_public` is the stored, publishing-facing flag and is
 * only ever changed in the group's edit form. */

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { IconEye, IconEyeOff, IconLock, IconPencil, IconPlus } from '@tabler/icons-react'
import {
  createMapFeatureGroupMutation,
  deleteMapFeatureGroupMutation,
  listMapFeatureGroupsQueryKey,
  listMapFeaturesQueryKey,
  updateMapFeatureGroupMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { plural } from '../calendars/plural'
import {
  Button,
  Checkbox,
  ColorSwatchPicker,
  ConfirmDialog,
  ErrorText,
  Input,
  SegmentedControl,
  useToast,
} from '../../components/ui'

export type SidebarGroup = {
  id: string
  name: string
  color: string | null
  fill: 'band' | 'flat' | 'none'
  hidden_from_public: boolean
}

const FILL_OPTIONS = [
  { value: 'band', label: 'Band' },
  { value: 'flat', label: 'Flat' },
  { value: 'none', label: 'None' },
]

export function GroupTree({
  worldId,
  mapId,
  groups,
  groupIdsOnMap,
  ungroupedCount,
  hiddenGroupIds,
  onToggleGroup,
}: {
  worldId: string
  mapId: string
  groups: SidebarGroup[]
  groupIdsOnMap: Set<string>
  ungroupedCount: number
  hiddenGroupIds: Set<string>
  onToggleGroup(groupId: string): void
}) {
  const [creating, setCreating] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  /** A group created here has no features yet — by definition — so the on-map
   * filter would hide it the instant it was saved and the "Group added" toast
   * would look like a lie. Keep showing this session's creations until the user
   * navigates away. */
  const [justCreated, setJustCreated] = useState<ReadonlySet<string>>(new Set())
  const isOnMap = (g: SidebarGroup) => groupIdsOnMap.has(g.id) || justCreated.has(g.id)
  const onMap = groups.filter(isOnMap)
  /** Not part of this map's legend, but there's no other place to rename or
   * delete them. */
  const elsewhere = groups.filter((g) => !isOnMap(g))
  const [showElsewhere, setShowElsewhere] = useState(false)

  const row = (group: SidebarGroup) =>
    editingId === group.id ? (
      <GroupForm
        key={group.id}
        worldId={worldId}
        mapId={mapId}
        group={group}
        onDone={() => setEditingId(null)}
      />
    ) : (
      <div key={group.id} className="flex items-center gap-2 rounded px-1 py-1 text-sm">
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-sm"
          style={{ backgroundColor: group.color ?? 'var(--color-ink-faint)' }}
          aria-hidden
        />
        <span className="min-w-0 flex-1 truncate text-ink">{group.name}</span>
        {group.hidden_from_public && (
          <IconLock
            size={13}
            className="shrink-0 text-ink-faint"
            aria-label={`${group.name} is hidden from the public`}
          />
        )}
        <button
          type="button"
          className="shrink-0 text-ink-faint hover:text-ink"
          aria-label={`Edit ${group.name}`}
          onClick={() => setEditingId(group.id)}
        >
          <IconPencil size={14} aria-hidden />
        </button>
        {isOnMap(group) && (
          <button
            type="button"
            className="shrink-0 text-ink-faint hover:text-ink"
            aria-label={
              hiddenGroupIds.has(group.id) ? `Show ${group.name}` : `Hide ${group.name}`
            }
            aria-pressed={!hiddenGroupIds.has(group.id)}
            onClick={() => onToggleGroup(group.id)}
          >
            {hiddenGroupIds.has(group.id) ? (
              <IconEyeOff size={15} aria-hidden />
            ) : (
              <IconEye size={15} aria-hidden />
            )}
          </button>
        )}
      </div>
    )

  return (
    <div className="space-y-1">
      {onMap.map(row)}
      {ungroupedCount > 0 && (
        <div className="flex items-center gap-2 rounded px-1 py-1 text-sm">
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm bg-ink-faint/40" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-ink-muted">Ungrouped</span>
          <span className="shrink-0 text-xs text-ink-faint">{ungroupedCount}</span>
        </div>
      )}
      {elsewhere.length > 0 && (
        <button
          type="button"
          aria-expanded={showElsewhere}
          className="rounded px-1 py-1 text-xs text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          onClick={() => setShowElsewhere(!showElsewhere)}
        >
          {showElsewhere ? 'Hide' : 'Show'} {plural(elsewhere.length, 'group')} not on this map
        </button>
      )}
      {showElsewhere && elsewhere.map(row)}
      {creating ? (
        <GroupForm
          worldId={worldId}
          mapId={mapId}
          onCreated={(id) => setJustCreated((prev) => new Set(prev).add(id))}
          onDone={() => setCreating(false)}
        />
      ) : (
        <Button variant="ghost" size="sm" icon={IconPlus} onClick={() => setCreating(true)}>
          New group
        </Button>
      )}
    </div>
  )
}

function GroupForm({
  worldId,
  mapId,
  group,
  onCreated,
  onDone,
}: {
  worldId: string
  mapId: string
  group?: SidebarGroup
  onCreated?(groupId: string): void
  onDone(): void
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState(group?.name ?? '')
  const [color, setColor] = useState(group?.color ?? '')
  /** null colour is a real, documented state ('inherit the neutral token'), not
   * an unset field. Track it separately so opening the form to rename a group
   * does not silently paint every feature in it red. */
  const [colorSet, setColorSet] = useState(group?.color != null)
  const [fill, setFill] = useState<SidebarGroup['fill']>(group?.fill ?? 'band')
  const [hidden, setHidden] = useState(group?.hidden_from_public ?? false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const invalidate = async () => {
    // Both: the legend changed, and a delete/fill change alters how existing
    // features render.
    await queryClient.invalidateQueries({
      queryKey: listMapFeatureGroupsQueryKey({ path: { world_id: worldId } }),
    })
    await queryClient.invalidateQueries({
      queryKey: listMapFeaturesQueryKey({ path: { world_id: worldId, map_id: mapId } }),
    })
  }

  const create = useMutation({
    ...createMapFeatureGroupMutation(),
    onSuccess: async (created) => {
      await invalidate()
      onCreated?.(created.id)
      toast.success('Group added')
      onDone()
    },
  })
  const update = useMutation({
    ...updateMapFeatureGroupMutation(),
    onSuccess: async () => {
      await invalidate()
      toast.success('Group saved')
      onDone()
    },
  })
  const remove = useMutation({
    ...deleteMapFeatureGroupMutation(),
    onSuccess: async () => {
      await invalidate()
      toast.success('Group removed')
      onDone()
    },
  })
  const busy = create.isPending || update.isPending || remove.isPending

  function submit() {
    const trimmed = name.trim()
    if (!trimmed) return
    const body = { name: trimmed, fill, hidden_from_public: hidden }
    if (group) {
      // An explicit null clears the colour; omitting the key leaves it alone.
      const changed = colorSet ? color : null
      const patch = changed !== (group.color ?? null) ? { ...body, color: changed } : body
      update.mutate({ path: { world_id: worldId, group_id: group.id }, body: patch })
      return
    }
    create.mutate({
      path: { world_id: worldId },
      body: colorSet ? { ...body, color } : body,
    })
  }

  return (
    <div className="space-y-2 rounded border border-hairline p-2">
      <Input
        aria-label="group name"
        placeholder="group name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <ColorSwatchPicker
        value={color}
        onChange={(hex) => {
          setColor(hex)
          setColorSet(true)
        }}
      />
      {colorSet && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setColor('')
            setColorSet(false)
          }}
        >
          Use the default colour
        </Button>
      )}
      <SegmentedControl
        aria-label="default region fill"
        options={FILL_OPTIONS}
        value={fill}
        onValueChange={(v) => setFill(v as SidebarGroup['fill'])}
      />
      <Checkbox label="Hidden from public" checked={hidden} onCheckedChange={setHidden} />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={submit} disabled={busy}>
          {group ? 'Save' : 'Add'}
        </Button>
        {group && (
          <Button
            size="sm"
            variant="danger"
            onClick={() => setConfirmingDelete(true)}
            disabled={busy}
          >
            Delete
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <ErrorText>
        {(create.isError ? errorDetail(create.error, 'Could not add group') : null) ??
          (update.isError ? errorDetail(update.error, 'Could not save group') : null)}
      </ErrorText>
      {group && (
        <ConfirmDialog
          open={confirmingDelete}
          onOpenChange={(open) => {
            setConfirmingDelete(open)
            remove.reset()
          }}
          title={`Delete ${group.name}?`}
          description={
            group.hidden_from_public
              ? 'Its features stay on the map and are marked hidden from the public, so deleting this group cannot publish them by accident.'
              : 'Its features stay on the map, just ungrouped.'
          }
          confirmLabel="Delete group"
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate({ path: { world_id: worldId, group_id: group.id } })}
        >
          <ErrorText>
            {remove.isError ? errorDetail(remove.error, 'Could not delete group') : null}
          </ErrorText>
        </ConfirmDialog>
      )}
    </div>
  )
}
