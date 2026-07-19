import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconX } from '@tabler/icons-react'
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
import {
  Button,
  Checkbox,
  Chip,
  ErrorText,
  Input,
  Select,
  useToast,
} from '../../components/ui'
import {
  batchValueIsValid,
  coerceBatchValue,
  hiddenFromPublicValue,
  NUMBER_VALUE_ERROR,
  type HiddenFromPublicOperation,
} from './batchValue'

type Operation =
  | 'add_tags'
  | 'remove_tags'
  | 'set_field'
  | 'add_relationship'
  | HiddenFromPublicOperation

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
  const toast = useToast()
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
      toast.success(`Updated ${res.updated} · skipped ${res.skipped}`)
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
        : operation === 'add_relationship'
          ? relTypeId !== '' && target !== null
          : true) // hide_from_public / show_to_public need only a selection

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
    } else if (operation === 'hide_from_public' || operation === 'show_to_public') {
      batch.mutate({
        path: { world_id: worldId },
        body: {
          operation: 'set_hidden_from_public',
          entity_ids: entityIds,
          value: hiddenFromPublicValue(operation),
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
        <div className="w-44">
          <Select
            aria-label="operation"
            items={[
              { value: 'add_tags', label: 'Add tags' },
              { value: 'remove_tags', label: 'Remove tags' },
              { value: 'set_field', label: 'Set field' },
              { value: 'add_relationship', label: 'Add relationship' },
              { value: 'hide_from_public', label: 'Hide from public' },
              { value: 'show_to_public', label: 'Show to public' },
            ]}
            value={operation}
            onValueChange={(v) => {
              setOperation(v as Operation)
              setResult(null)
            }}
          />
        </div>

        {(operation === 'add_tags' || operation === 'remove_tags') && (
          <div className="w-48">
            <Input
              aria-label="tags"
              placeholder="tags, comma separated"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
            />
          </div>
        )}

        {operation === 'set_field' &&
          (singleTypeId === null ? (
            <span className="text-sm text-ink-faint">
              select entities of one type to set a field
            </span>
          ) : (
            <>
              <div className="w-44">
                <Select
                  aria-label="field"
                  items={(definitions.data ?? []).map((d) => ({ value: d.id, label: d.label }))}
                  value={fieldId || null}
                  placeholder="choose a field…"
                  onValueChange={setFieldId}
                />
              </div>
              {selectedDef?.field_type === 'boolean' ? (
                <Checkbox
                  aria-label="value"
                  label="value"
                  checked={checked}
                  onCheckedChange={setChecked}
                />
              ) : selectedDef?.field_type === 'single_select' ? (
                <div className="w-40">
                  <Select
                    aria-label="value"
                    items={[
                      { value: '', label: '— clear —' },
                      ...(((selectedDef.config as { options?: string[] }).options) ?? []).map(
                        (o) => ({ value: o, label: o }),
                      ),
                    ]}
                    value={rawValue}
                    onValueChange={setRawValue}
                  />
                </div>
              ) : (
                <div className="w-48">
                  <Input
                    aria-label="value"
                    placeholder="value (empty clears)"
                    value={rawValue}
                    onChange={(e) => setRawValue(e.target.value)}
                  />
                </div>
              )}
              {!valueValid && (
                <span className="text-sm text-danger">{NUMBER_VALUE_ERROR}</span>
              )}
            </>
          ))}

        {operation === 'add_relationship' && (
          <>
            <div className="w-44">
              <Select
                aria-label="relationship type"
                items={(relTypes.data ?? []).map((t) => ({ value: t.id, label: t.forward_label }))}
                value={relTypeId || null}
                placeholder="each selected is…"
                onValueChange={setRelTypeId}
              />
            </div>
            {target ? (
              <span className="flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-sm text-primary">
                {target.name}
                <button
                  type="button"
                  aria-label="clear target"
                  className="rounded text-ink-faint hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                  onClick={() => setTarget(null)}
                >
                  <IconX size={12} aria-hidden />
                </button>
              </span>
            ) : (
              <div className="w-48">
                <Input
                  placeholder="find an entity…"
                  value={targetSearch}
                  onChange={(e) => setTargetSearch(e.target.value)}
                />
              </div>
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
            <Chip
              key={r.id}
              onClick={() => {
                setTarget({ id: r.id, name: r.name })
                setTargetSearch('')
              }}
            >
              {r.name}
            </Chip>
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
