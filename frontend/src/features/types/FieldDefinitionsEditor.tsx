import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createFieldDefinitionMutation,
  deleteFieldDefinitionMutation,
  listEntityTypesOptions,
  listFieldDefinitionsOptions,
  listFieldDefinitionsQueryKey,
  updateFieldDefinitionMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { FieldDefinitionOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Button, ErrorText, Input, Label } from '../../components/ui'
import { buildConfig, FIELD_TYPES, type FieldTypeName } from './fieldConfig'

export default function FieldDefinitionsEditor({
  worldId,
  typeId,
}: {
  worldId: string
  typeId: string
}) {
  const queryClient = useQueryClient()
  const fields = useQuery(
    listFieldDefinitionsOptions({ path: { world_id: worldId, type_id: typeId } }),
  )
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listFieldDefinitionsQueryKey({
        path: { world_id: worldId, type_id: typeId },
      }),
    })
  const remove = useMutation({ ...deleteFieldDefinitionMutation(), onSuccess: invalidate })

  return (
    <div className="mt-4 space-y-3 border-t border-hairline pt-3">
      {fields.isError && (
        <ErrorText>{errorDetail(fields.error, 'Could not load fields')}</ErrorText>
      )}
      {fields.isPending && <p className="text-sm text-ink-faint">Loading…</p>}
      {fields.isSuccess && fields.data.length === 0 && (
        <p className="text-sm text-ink-muted">No custom fields yet.</p>
      )}
      <ul className="space-y-2">
        {(fields.data ?? []).map((f) => (
          <FieldRow
            key={f.id}
            worldId={worldId}
            typeId={typeId}
            field={f}
            onChanged={invalidate}
            onDelete={() =>
              remove.mutate({
                path: { world_id: worldId, type_id: typeId, field_id: f.id },
              })
            }
          />
        ))}
      </ul>
      <ErrorText>
        {remove.isError ? errorDetail(remove.error, 'Could not delete field') : null}
      </ErrorText>
      <NewFieldForm worldId={worldId} typeId={typeId} onCreated={invalidate} />
    </div>
  )
}

function FieldRow({
  worldId,
  typeId,
  field,
  onChanged,
  onDelete,
}: {
  worldId: string
  typeId: string
  field: FieldDefinitionOut
  onChanged: () => void
  onDelete: () => void
}) {
  const [label, setLabel] = useState(field.label)
  const [required, setRequired] = useState(field.required)
  const update = useMutation({ ...updateFieldDefinitionMutation(), onSuccess: onChanged })
  const dirty = label !== field.label || required !== field.required

  return (
    <li className="flex flex-wrap items-center gap-2 rounded border border-hairline px-2 py-1">
      <input
        aria-label={`label ${field.label}`}
        className="rounded border border-hairline px-2 py-1 text-sm"
        maxLength={100}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <span className="text-xs text-ink-faint">
        {field.field_type} · {field.key}
      </span>
      <label className="flex items-center gap-1 text-xs text-ink-faint">
        <input
          type="checkbox"
          aria-label={`required ${field.label}`}
          className="accent-primary"
          checked={required}
          onChange={(e) => setRequired(e.target.checked)}
        />
        required
      </label>
      {dirty && (
        <Button
          disabled={update.isPending || !label.trim()}
          onClick={() =>
            update.mutate({
              path: { world_id: worldId, type_id: typeId, field_id: field.id },
              body: { label, required },
            })
          }
        >
          Save {field.label}
        </Button>
      )}
      <button
        type="button"
        aria-label={`delete ${field.label}`}
        className="ml-auto text-ink-muted hover:text-danger"
        onClick={onDelete}
      >
        Delete {field.label}
      </button>
      <ErrorText>
        {update.isError ? errorDetail(update.error, 'Could not update field') : null}
      </ErrorText>
    </li>
  )
}

function NewFieldForm({
  worldId,
  typeId,
  onCreated,
}: {
  worldId: string
  typeId: string
  onCreated: () => void
}) {
  const [label, setLabel] = useState('')
  const [fieldType, setFieldType] = useState<FieldTypeName>('text')
  const [options, setOptions] = useState('')
  const [targetTypeId, setTargetTypeId] = useState('')
  const [defaultRaw, setDefaultRaw] = useState('')
  const [required, setRequired] = useState(false)

  const entityTypes = useQuery(listEntityTypesOptions({ path: { world_id: worldId } }))
  const create = useMutation({
    ...createFieldDefinitionMutation(),
    onSuccess: () => {
      setLabel('')
      setOptions('')
      setDefaultRaw('')
      setRequired(false)
      onCreated()
    },
  })

  return (
    <div className="space-y-2 rounded bg-ink/5 p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <Label htmlFor={`new-field-${typeId}`}>New field label</Label>
          <Input
            id={`new-field-${typeId}`}
            maxLength={100}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={`new-field-type-${typeId}`}>Field type</Label>
          <select
            id={`new-field-type-${typeId}`}
            className="rounded border border-hairline bg-ground px-2 py-2 text-sm text-ink"
            value={fieldType}
            onChange={(e) => setFieldType(e.target.value as FieldTypeName)}
          >
            {FIELD_TYPES.map((t) => (
              <option key={t} value={t}>
                {t.replace('_', ' ')}
              </option>
            ))}
          </select>
        </div>
        {(fieldType === 'single_select' || fieldType === 'multi_select') && (
          <div>
            <Label htmlFor={`new-field-options-${typeId}`}>Options (comma separated)</Label>
            <Input
              id={`new-field-options-${typeId}`}
              value={options}
              onChange={(e) => setOptions(e.target.value)}
            />
          </div>
        )}
        {fieldType === 'reference' && (
          <div>
            <Label htmlFor={`new-field-target-${typeId}`}>Target type (optional)</Label>
            <select
              id={`new-field-target-${typeId}`}
              className="rounded border border-hairline bg-ground px-2 py-2 text-sm text-ink"
              value={targetTypeId}
              onChange={(e) => setTargetTypeId(e.target.value)}
            >
              <option value="">any</option>
              {(entityTypes.data ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <Label htmlFor={`new-field-default-${typeId}`}>Default (optional)</Label>
          <Input
            id={`new-field-default-${typeId}`}
            value={defaultRaw}
            onChange={(e) => setDefaultRaw(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-1 pb-2 text-xs text-ink-faint">
          <input
            type="checkbox"
            className="accent-primary"
            checked={required}
            onChange={(e) => setRequired(e.target.checked)}
          />
          required
        </label>
        <Button
          disabled={create.isPending || !label.trim()}
          onClick={() =>
            create.mutate({
              path: { world_id: worldId, type_id: typeId },
              body: {
                label: label.trim(),
                field_type: fieldType,
                config: buildConfig({ fieldType, options, targetTypeId, defaultRaw }),
                required,
              },
            })
          }
        >
          Add field
        </Button>
      </div>
      <ErrorText>
        {create.isError ? errorDetail(create.error, 'Could not create field') : null}
      </ErrorText>
    </div>
  )
}
