import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconDeviceFloppy, IconTrash } from '@tabler/icons-react'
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
import {
  Button,
  Checkbox,
  ConfirmDialog,
  ErrorText,
  IconButton,
  Input,
  Label,
  Select,
  SkeletonRows,
  useToast,
} from '../../components/ui'
import { buildConfig, FIELD_TYPES, type FieldTypeName } from './fieldConfig'

export default function FieldDefinitionsEditor({
  worldId,
  typeId,
}: {
  worldId: string
  typeId: string
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [deleting, setDeleting] = useState<FieldDefinitionOut | null>(null)
  const fields = useQuery(
    listFieldDefinitionsOptions({ path: { world_id: worldId, type_id: typeId } }),
  )
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listFieldDefinitionsQueryKey({
        path: { world_id: worldId, type_id: typeId },
      }),
    })
  const remove = useMutation({
    ...deleteFieldDefinitionMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Field deleted')
      setDeleting(null)
    },
  })

  return (
    <div className="mt-4 space-y-3 border-t border-hairline pt-3">
      {fields.isError && (
        <ErrorText>{errorDetail(fields.error, 'Could not load fields')}</ErrorText>
      )}
      {fields.isPending && <SkeletonRows count={2} />}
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
            onDelete={() => setDeleting(f)}
          />
        ))}
      </ul>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (open) return
          setDeleting(null)
          remove.reset()
        }}
        title={`Delete field ${deleting?.label ?? ''}?`}
        description="Stored values for this field will no longer be shown."
        confirmLabel="Delete"
        danger
        busy={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate({
            path: { world_id: worldId, type_id: typeId, field_id: deleting.id },
          })
        }
      >
        <ErrorText>
          {remove.isError ? errorDetail(remove.error, 'Could not delete field') : null}
        </ErrorText>
      </ConfirmDialog>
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
  const toast = useToast()
  const [label, setLabel] = useState(field.label)
  const [required, setRequired] = useState(field.required)
  const update = useMutation({
    ...updateFieldDefinitionMutation(),
    onSuccess: () => {
      onChanged()
      toast.success('Field saved')
    },
  })
  const dirty = label !== field.label || required !== field.required

  return (
    <li className="flex flex-wrap items-center gap-2 rounded border border-hairline px-2 py-1">
      <div className="w-40">
        <Input
          aria-label={`label ${field.label}`}
          maxLength={100}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>
      <span className="text-xs text-ink-faint">
        {field.field_type.replace('_', ' ')} · <span className="font-mono text-ink-faint">{field.key}</span>
      </span>
      <Checkbox
        aria-label={`required at creation ${field.label}`}
        label="Required at creation"
        title="Must be filled in when the entity is first created; not enforced on later edits."
        checked={required}
        onCheckedChange={setRequired}
      />
      {dirty && (
        <Button
          icon={IconDeviceFloppy}
          aria-label={`Save ${field.label}`}
          disabled={update.isPending || !label.trim()}
          onClick={() =>
            update.mutate({
              path: { world_id: worldId, type_id: typeId, field_id: field.id },
              body: { label, required },
            })
          }
        >
          Save
        </Button>
      )}
      <IconButton
        size="sm"
        label={`delete ${field.label}`}
        icon={IconTrash}
        variant="ghost-danger"
        className="ml-auto"
        onClick={onDelete}
      />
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
  const toast = useToast()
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
      toast.success('Field added')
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
          <Select
            id={`new-field-type-${typeId}`}
            items={FIELD_TYPES.map((t) => ({ value: t, label: t.replace('_', ' ') }))}
            value={fieldType}
            onValueChange={(v) => setFieldType(v as FieldTypeName)}
          />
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
            <Select
              id={`new-field-target-${typeId}`}
              items={[
                { value: '', label: 'any' },
                ...(entityTypes.data ?? []).map((t) => ({ value: t.id, label: t.name })),
              ]}
              value={targetTypeId}
              onValueChange={setTargetTypeId}
            />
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
        <Checkbox
          className="pb-2"
          label="Required at creation"
          title="Must be filled in when the entity is first created; not enforced on later edits."
          checked={required}
          onCheckedChange={setRequired}
        />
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
