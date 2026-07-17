import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  batchUpdateEntitiesMutation,
  listEntitiesQueryKey,
  listFieldDefinitionsOptions,
  listRelationshipTypesOptions,
  listTagsQueryKey,
  searchWorldOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import type { BatchResult, EntityOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Button, ErrorText } from '../../components/ui'
import { batchValueIsValid, coerceBatchValue, NUMBER_VALUE_ERROR } from './batchValue'

type Operation = 'add_tags' | 'remove_tags' | 'set_field' | 'add_relationship'

export default function BatchBar({
  worldId,
  selected,
  onClear,
}: {
  worldId: string
  selected: EntityOut[]
  onClear: () => void
}) {
  const queryClient = useQueryClient()
  const [operation, setOperation] = useState<Operation>('add_tags')
  const [tags, setTags] = useState('')
  const [fieldId, setFieldId] = useState('')
  const [rawValue, setRawValue] = useState('')
  const [checked, setChecked] = useState(false)
  const [relTypeId, setRelTypeId] = useState('')
  const [targetSearch, setTargetSearch] = useState('')
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null)
  const [result, setResult] = useState<BatchResult | null>(null)

  const entityIds = selected.map((e) => e.id)
  const typeIds = useMemo(
    () => new Set(selected.map((e) => e.entity_type_id)),
    [selected],
  )
  const singleTypeId = typeIds.size === 1 ? selected[0].entity_type_id : null

  const definitions = useQuery({
    ...listFieldDefinitionsOptions({
      path: { world_id: worldId, type_id: singleTypeId ?? '' },
    }),
    enabled: operation === 'set_field' && singleTypeId !== null,
  })
  const relTypes = useQuery({
    ...listRelationshipTypesOptions({ path: { world_id: worldId } }),
    enabled: operation === 'add_relationship',
  })
  const targets = useQuery({
    ...searchWorldOptions({ path: { world_id: worldId }, query: { q: targetSearch } }),
    enabled: operation === 'add_relationship' && targetSearch.trim().length >= 2,
  })

  const batch = useMutation({
    ...batchUpdateEntitiesMutation(),
    onSuccess: async (res) => {
      setResult(res)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: listEntitiesQueryKey({ path: { world_id: worldId } }),
        }),
        queryClient.invalidateQueries({
          queryKey: listTagsQueryKey({ path: { world_id: worldId } }),
        }),
      ])
    },
  })

  const tagList = tags.split(',').map((t) => t.trim()).filter(Boolean)
  const selectedDef = (definitions.data ?? []).find((d) => d.id === fieldId)
  const valueValid = selectedDef === undefined || batchValueIsValid(selectedDef, rawValue)
  const canApply =
    !batch.isPending &&
    selected.length > 0 &&
    (operation === 'add_tags' || operation === 'remove_tags'
      ? tagList.length > 0
      : operation === 'set_field'
        ? selectedDef !== undefined && valueValid
        : relTypeId !== '' && target !== null)

  const apply = () => {
    setResult(null)
    if (operation === 'add_tags' || operation === 'remove_tags') {
      batch.mutate({
        path: { world_id: worldId },
        body: { operation, entity_ids: entityIds, tags: tagList },
      })
    } else if (operation === 'set_field' && selectedDef && valueValid) {
      batch.mutate({
        path: { world_id: worldId },
        body: {
          operation: 'set_field',
          entity_ids: entityIds,
          field_definition_id: selectedDef.id,
          value: coerceBatchValue(selectedDef, rawValue, checked),
        },
      })
    } else if (operation === 'add_relationship' && target) {
      batch.mutate({
        path: { world_id: worldId },
        body: {
          operation: 'add_relationship',
          entity_ids: entityIds,
          relationship_type_id: relTypeId,
          target_entity_id: target.id,
        },
      })
    }
  }

  return (
    <div className="space-y-2 rounded border border-primary/40 bg-primary/10 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-sm font-medium text-ink">
          {selected.length} selected
        </span>
        <label htmlFor="batch-op" className="sr-only">
          Operation
        </label>
        <select
          id="batch-op"
          aria-label="operation"
          className="rounded border border-hairline bg-ground px-2 py-1 text-sm text-ink"
          value={operation}
          onChange={(e) => {
            setOperation(e.target.value as Operation)
            setResult(null)
          }}
        >
          <option value="add_tags">Add tags</option>
          <option value="remove_tags">Remove tags</option>
          <option value="set_field">Set field</option>
          <option value="add_relationship">Add relationship</option>
        </select>

        {(operation === 'add_tags' || operation === 'remove_tags') && (
          <input
            aria-label="tags"
            className="rounded border border-hairline px-2 py-1 text-sm"
            placeholder="tags, comma separated"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
          />
        )}

        {operation === 'set_field' &&
          (singleTypeId === null ? (
            <span className="text-sm text-ink-faint">
              select entities of one type to set a field
            </span>
          ) : (
            <>
              <label htmlFor="batch-field" className="sr-only">
                Field
              </label>
              <select
                id="batch-field"
                aria-label="field"
                className="rounded border border-hairline bg-ground px-2 py-1 text-sm text-ink"
                value={fieldId}
                onChange={(e) => setFieldId(e.target.value)}
              >
                <option value="">choose a field…</option>
                {(definitions.data ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
              {selectedDef?.field_type === 'boolean' ? (
                <label className="flex items-center gap-1 text-sm text-ink-muted">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    aria-label="value"
                    checked={checked}
                    onChange={(e) => setChecked(e.target.checked)}
                  />
                  value
                </label>
              ) : selectedDef?.field_type === 'single_select' ? (
                <select
                  aria-label="value"
                  className="rounded border border-hairline bg-ground px-2 py-1 text-sm text-ink"
                  value={rawValue}
                  onChange={(e) => setRawValue(e.target.value)}
                >
                  <option value="">— clear —</option>
                  {(((selectedDef.config as { options?: string[] }).options) ?? []).map(
                    (o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ),
                  )}
                </select>
              ) : (
                <input
                  aria-label="value"
                  className="rounded border border-hairline px-2 py-1 text-sm"
                  placeholder="value (empty clears)"
                  value={rawValue}
                  onChange={(e) => setRawValue(e.target.value)}
                />
              )}
              {!valueValid && (
                <span className="text-sm text-danger">{NUMBER_VALUE_ERROR}</span>
              )}
            </>
          ))}

        {operation === 'add_relationship' && (
          <>
            <label htmlFor="batch-rel-type" className="sr-only">
              Relationship type
            </label>
            <select
              id="batch-rel-type"
              aria-label="relationship type"
              className="rounded border border-hairline bg-ground px-2 py-1 text-sm text-ink"
              value={relTypeId}
              onChange={(e) => setRelTypeId(e.target.value)}
            >
              <option value="">each selected is…</option>
              {(relTypes.data ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.forward_label}
                </option>
              ))}
            </select>
            {target ? (
              <span className="flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-sm text-primary">
                {target.name}
                <button
                  type="button"
                  aria-label="clear target"
                  className="text-primary/60 hover:text-primary"
                  onClick={() => setTarget(null)}
                >
                  ×
                </button>
              </span>
            ) : (
              <input
                className="rounded border border-hairline px-2 py-1 text-sm"
                placeholder="find an entity…"
                value={targetSearch}
                onChange={(e) => setTargetSearch(e.target.value)}
              />
            )}
          </>
        )}

        <Button onClick={apply} disabled={!canApply}>
          Apply
        </Button>
        <Button variant="ghost" onClick={onClear}>
          Clear selection
        </Button>
      </div>
      {operation === 'add_relationship' && !target && (targets.data ?? []).length > 0 && (
        <div className="flex flex-wrap gap-1">
          {(targets.data ?? []).map((r) => (
            <button
              key={r.id}
              type="button"
              className="rounded-full border border-hairline bg-surface px-2 py-0.5 text-xs hover:bg-ink/10"
              onClick={() => {
                setTarget({ id: r.id, name: r.name })
                setTargetSearch('')
              }}
            >
              {r.name}
            </button>
          ))}
        </div>
      )}
      {operation === 'add_relationship' && (
        <p className="text-xs text-ink-faint">
          Links each selected entity → target. For the inverse direction,
          select the other side instead.
        </p>
      )}
      {result && (
        <p className="text-sm text-ink-muted">
          Updated {result.updated} · skipped {result.skipped}
        </p>
      )}
      <ErrorText>
        {batch.isError ? errorDetail(batch.error, 'Batch operation failed') : null}
      </ErrorText>
    </div>
  )
}
