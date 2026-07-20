import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconX } from '@tabler/icons-react'
import {
  createEntityMutation,
  createMapPinMutation,
  deleteMapPinMutation,
  listEntityTypesOptions,
  listMapPinsQueryKey,
  searchWorldOptions,
  updateMapPinMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { MapPinOut, MapPinUpdate } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Checkbox,
  Chip,
  ConfirmDialog,
  ErrorText,
  Input,
  Select,
  useToast,
} from '../../components/ui'

/** Edit-mode form for a map pin: search-and-link an existing entity, create
 * one inline, link to another map, give it a bare label, or delete it.
 * Mirrors AddRelationshipForm's search-then-Chip-pick flow. Props-pure —
 * no route hooks — so pages (Task 10) can mount it for both a fresh
 * `draft` placement and an existing `pin`. */
export function PinEditor({
  worldId,
  mapId,
  mode,
  pin,
  draft,
  otherMaps,
  onDone,
}: {
  worldId: string
  mapId: string
  mode: 'create' | 'edit'
  pin?: MapPinOut
  draft?: { x: number; y: number }
  otherMaps: { id: string; name: string }[]
  onDone(): void
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(
    pin?.entity ? { id: pin.entity.id, name: pin.entity.name } : null,
  )
  const [creatingNew, setCreatingNew] = useState(false)
  const [newName, setNewName] = useState('')
  const [newTypeId, setNewTypeId] = useState<string | null>(null)
  const [targetMapId, setTargetMapId] = useState<string | null>(pin?.target_map?.id ?? null)
  const [label, setLabel] = useState(pin?.label ?? '')
  const [hidden, setHidden] = useState(pin?.hidden_from_public ?? false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const results = useQuery({
    ...searchWorldOptions({ path: { world_id: worldId }, query: { q: search } }),
    enabled: !creatingNew && !picked && search.trim().length >= 2,
  })
  const types = useQuery({
    ...listEntityTypesOptions({ path: { world_id: worldId } }),
    enabled: creatingNew,
  })

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listMapPinsQueryKey({ path: { world_id: worldId, map_id: mapId } }),
    })

  const createEntity = useMutation({ ...createEntityMutation() })
  const createPin = useMutation({
    ...createMapPinMutation(),
    onSuccess: async () => {
      await invalidate()
      toast.success('Pin added')
      onDone()
    },
  })
  const updatePin = useMutation({
    ...updateMapPinMutation(),
    onSuccess: async () => {
      await invalidate()
      toast.success('Pin updated')
      onDone()
    },
  })
  const deletePin = useMutation({
    ...deleteMapPinMutation(),
    onSuccess: async () => {
      await invalidate()
      toast.success('Pin removed')
      onDone()
    },
  })

  const busy =
    createEntity.isPending || createPin.isPending || updatePin.isPending || deletePin.isPending

  async function submit() {
    setFormError(null)
    let entityId = picked?.id ?? null
    if (creatingNew) {
      if (newName.trim() === '' || newTypeId === null) {
        setFormError('New entity needs a name and a type')
        return
      }
      try {
        const created = await createEntity.mutateAsync({
          path: { world_id: worldId },
          body: { name: newName.trim(), entity_type_id: newTypeId },
        })
        entityId = created.id
      } catch {
        // Mutation state already surfaces the error via the ErrorText chain.
        return
      }
    }
    const trimmedLabel = label.trim() === '' ? null : label.trim()
    if (!entityId && !targetMapId && !trimmedLabel) {
      setFormError('Link an entity or a map, or give the pin a label')
      return
    }
    if (mode === 'create') {
      createPin.mutate({
        path: { world_id: worldId, map_id: mapId },
        body: {
          x: draft!.x,
          y: draft!.y,
          hidden_from_public: hidden,
          entity_id: entityId,
          target_map_id: targetMapId,
          label: trimmedLabel,
        },
      })
      return
    }
    // Edit: MapPinUpdate is a partial-update schema, and the route
    // re-validates "at least one anchor" against the merged result — so
    // only send the fields that actually changed, not a full resend.
    const originalEntityId = pin?.entity?.id ?? null
    const originalTargetMapId = pin?.target_map?.id ?? null
    const originalLabel = pin?.label ?? null
    const originalHidden = pin?.hidden_from_public ?? false
    const body: MapPinUpdate = {}
    if (entityId !== originalEntityId) body.entity_id = entityId
    if (targetMapId !== originalTargetMapId) body.target_map_id = targetMapId
    if (trimmedLabel !== originalLabel) body.label = trimmedLabel
    if (hidden !== originalHidden) body.hidden_from_public = hidden
    if (Object.keys(body).length === 0) {
      onDone()
      return
    }
    updatePin.mutate({
      path: { world_id: worldId, map_id: mapId, pin_id: pin!.id },
      body,
    })
  }

  return (
    <div className="space-y-2">
      {!creatingNew && picked === null && (
        <>
          <Input
            placeholder="find an entity…"
            aria-label="find an entity"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {(results.data ?? []).length > 0 && (
            <div className="flex flex-wrap gap-1">
              {(results.data ?? []).map((r) => (
                <Chip
                  key={r.id}
                  onClick={() => {
                    setPicked({ id: r.id, name: r.name })
                    setSearch('')
                  }}
                >
                  {r.name}
                </Chip>
              ))}
            </div>
          )}
          <Button variant="ghost" size="sm" onClick={() => setCreatingNew(true)}>
            New entity…
          </Button>
        </>
      )}
      {picked && (
        <span className="flex w-fit items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-sm text-primary">
          {picked.name}
          <button
            type="button"
            aria-label="clear entity"
            className="rounded text-ink-faint hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
            onClick={() => setPicked(null)}
          >
            <IconX size={12} aria-hidden />
          </button>
        </span>
      )}
      {creatingNew && (
        <div className="space-y-2">
          <Input
            placeholder="entity name"
            aria-label="new entity name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <Select
            aria-label="new entity type"
            items={(types.data ?? []).map((t) => ({ value: t.id, label: t.name }))}
            value={newTypeId}
            onValueChange={setNewTypeId}
          />
          <Button variant="ghost" size="sm" onClick={() => setCreatingNew(false)}>
            Back to search
          </Button>
        </div>
      )}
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
      <Input
        placeholder="label (optional)"
        aria-label="pin label"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <Checkbox label="Hidden from public" checked={hidden} onCheckedChange={setHidden} />
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={submit} disabled={busy}>
          {mode === 'create' ? 'Add pin' : 'Save'}
        </Button>
        {mode === 'edit' && (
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
        {formError ??
          (createEntity.isError
            ? errorDetail(createEntity.error, 'Could not create entity')
            : null) ??
          (createPin.isError ? errorDetail(createPin.error, 'Could not save pin') : null) ??
          (updatePin.isError ? errorDetail(updatePin.error, 'Could not save pin') : null) ??
          (deletePin.isError ? errorDetail(deletePin.error, 'Could not delete pin') : null)}
      </ErrorText>
      {mode === 'edit' && pin && (
        <ConfirmDialog
          open={confirmingDelete}
          onOpenChange={setConfirmingDelete}
          title="Delete this pin?"
          confirmLabel="Delete"
          danger
          busy={deletePin.isPending}
          onConfirm={() =>
            deletePin.mutate({ path: { world_id: worldId, map_id: mapId, pin_id: pin.id } })
          }
        />
      )}
    </div>
  )
}
