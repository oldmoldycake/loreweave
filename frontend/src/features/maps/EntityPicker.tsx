/** Search-and-link an existing entity, or create one inline. Extracted from
 * PinEditor so FeatureInspector reuses it verbatim; mirrors
 * AddRelationshipForm's search-then-Chip-pick flow.
 *
 * One behaviour change from PinEditor: inline creation happens when the user
 * confirms the sub-form (and reports the created entity as the pick) rather
 * than deferring to an outer submit — the inspector saves field-by-field, so
 * there is no single submit to defer to. */

import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  createEntityMutation,
  listEntityTypesOptions,
  searchWorldOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Chip, ErrorText, Input, Select } from '../../components/ui'

export function EntityPicker({
  worldId,
  value,
  onChange,
  disabled = false,
}: {
  worldId: string
  value: { id: string; name: string } | null
  onChange(next: { id: string; name: string } | null): void
  disabled?: boolean
}) {
  const [search, setSearch] = useState('')
  const [creatingNew, setCreatingNew] = useState(false)
  const [newName, setNewName] = useState('')
  const [newTypeId, setNewTypeId] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const results = useQuery({
    ...searchWorldOptions({ path: { world_id: worldId }, query: { q: search } }),
    enabled: !creatingNew && value === null && search.trim().length >= 2,
  })
  const types = useQuery({
    ...listEntityTypesOptions({ path: { world_id: worldId } }),
    enabled: creatingNew,
  })
  const createEntity = useMutation({ ...createEntityMutation() })

  /** One exit for the sub-form. The error text lives outside the create/search
   * branch, so leaving the form without clearing it stranded a create-time
   * validation message under the search box — and a surviving newTypeId made
   * the next inline creation silently reuse the last type. */
  function closeCreateForm() {
    setCreatingNew(false)
    setFormError(null)
    setNewName('')
    setNewTypeId(null)
  }

  async function createAndPick() {
    setFormError(null)
    if (newName.trim() === '' || newTypeId === null) {
      setFormError('New entity needs a name and a type')
      return
    }
    try {
      const created = await createEntity.mutateAsync({
        path: { world_id: worldId },
        body: { name: newName.trim(), entity_type_id: newTypeId },
      })
      onChange({ id: created.id, name: created.name })
      closeCreateForm()
    } catch {
      // errorDetail below already surfaces the failure.
    }
  }

  if (value !== null) {
    return (
      <div className="flex">
        <Chip selected onRemove={() => onChange(null)} removeLabel="clear entity">
          {value.name}
        </Chip>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {creatingNew ? (
        <>
          <Input
            placeholder="entity name"
            aria-label="new entity name"
            value={newName}
            disabled={disabled}
            onChange={(e) => {
              setNewName(e.target.value)
              if (formError) setFormError(null)
            }}
          />
          <Select
            aria-label="new entity type"
            items={(types.data ?? []).map((t) => ({ value: t.id, label: t.name }))}
            value={newTypeId}
            onValueChange={setNewTypeId}
          />
          <div className="flex gap-2">
            <Button size="sm" onClick={createAndPick} disabled={disabled || createEntity.isPending}>
              Create
            </Button>
            <Button size="sm" variant="ghost" onClick={closeCreateForm}>
              Back to search
            </Button>
          </div>
        </>
      ) : (
        <>
          <Input
            placeholder="find an entity…"
            aria-label="find an entity"
            value={search}
            disabled={disabled}
            onChange={(e) => setSearch(e.target.value)}
          />
          {(results.data ?? []).length > 0 && (
            <div className="flex flex-wrap gap-1">
              {(results.data ?? []).map((r) => (
                <Chip
                  key={r.id}
                  onClick={() => {
                    onChange({ id: r.id, name: r.name })
                    setSearch('')
                  }}
                >
                  {r.name}
                </Chip>
              ))}
            </div>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setCreatingNew(true)}
            disabled={disabled}
          >
            New entity…
          </Button>
        </>
      )}
      <ErrorText>
        {formError ??
          (createEntity.isError
            ? errorDetail(createEntity.error, 'Could not create entity')
            : null)}
      </ErrorText>
    </div>
  )
}
