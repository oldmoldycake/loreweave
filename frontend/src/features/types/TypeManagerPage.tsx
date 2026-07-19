import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { IconCopy, IconDeviceFloppy, IconListDetails, IconTrash } from '@tabler/icons-react'
import {
  createEntityTypeMutation,
  deleteEntityTypeMutation,
  duplicateEntityTypeMutation,
  listEntityTypesOptions,
  listEntityTypesQueryKey,
  updateEntityTypeMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { EntityTypeOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  ColorSwatchPicker,
  ConfirmDialog,
  ErrorText,
  Input,
  Label,
  SkeletonRows,
  nextDefaultColor,
  useToast,
} from '../../components/ui'
import { useWorldRole } from '../worlds/useWorldRole'
import { requiredError } from '../forms/validation'
import FieldDefinitionsEditor from './FieldDefinitionsEditor'
import { IconPicker } from './IconPicker'
import RelationshipTypesSection from './RelationshipTypesSection'

export default function TypeManagerPage() {
  const { worldId } = useParams()
  const { canEdit } = useWorldRole(worldId)
  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <h1 className="font-display text-2xl font-semibold text-ink">Types & fields</h1>
      {types.isError && (
        <ErrorText>{errorDetail(types.error, 'Could not load entity types')}</ErrorText>
      )}
      {types.isPending && <SkeletonRows count={3} />}
      {canEdit ? (
        <>
          <section className="space-y-3" aria-label="entity types">
            {(types.data ?? []).map((t) => (
              <TypeRow key={t.id} worldId={worldId!} type={t} />
            ))}
          </section>
          <NewTypeForm
            worldId={worldId!}
            existingColors={(types.data ?? []).map((t) => t.color)}
          />
          <RelationshipTypesSection worldId={worldId!} />
        </>
      ) : (
        <section className="space-y-2" aria-label="entity types">
          {(types.data ?? []).map((t) => (
            <div key={t.id} className="flex items-center gap-2 rounded border border-hairline bg-surface px-3 py-2">
              <span className="h-4 w-4 rounded-full" style={{ backgroundColor: t.color }} aria-hidden />
              <span className="text-sm text-ink">{t.name}</span>
            </div>
          ))}
          <p className="text-xs text-ink-faint">Viewers can browse types but not change them.</p>
        </section>
      )}
    </div>
  )
}

function TypeRow({ worldId, type }: { worldId: string; type: EntityTypeOut }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState(type.name)
  const [icon, setIcon] = useState(type.icon)
  const [color, setColor] = useState(type.color)
  const [showFields, setShowFields] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listEntityTypesQueryKey({ path: { world_id: worldId } }),
    })
  const update = useMutation({
    ...updateEntityTypeMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Type saved')
    },
  })
  const duplicate = useMutation({
    ...duplicateEntityTypeMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Type duplicated')
    },
  })
  const remove = useMutation({
    ...deleteEntityTypeMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Type deleted')
    },
  })
  const failed = [update, duplicate, remove].find((m) => m.isError)
  const dirty = name !== type.name || icon !== type.icon || color !== type.color

  return (
    <Card>
      <div className="flex flex-wrap items-end gap-2">
        <span
          className="h-9 w-9 shrink-0 self-center rounded-full"
          style={{ backgroundColor: type.color }}
          aria-hidden
        />
        <div>
          <Label htmlFor={`type-name-${type.id}`}>Name</Label>
          <Input
            id={`type-name-${type.id}`}
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <Label>Icon</Label>
          <IconPicker value={icon} onChange={setIcon} />
        </div>
        <div>
          <Label htmlFor={`type-color-${type.id}`}>Color</Label>
          <ColorSwatchPicker id={`type-color-${type.id}`} value={color} onChange={setColor} />
        </div>
        {dirty && (
          <Button
            icon={IconDeviceFloppy}
            aria-label={`Save type ${name}`}
            disabled={update.isPending || !name.trim() || !icon.trim()}
            onClick={() =>
              update.mutate({
                path: { world_id: worldId, type_id: type.id },
                body: { name: name.trim(), icon: icon.trim(), color },
              })
            }
          >
            Save
          </Button>
        )}
        <Button
          variant="ghost"
          icon={IconListDetails}
          aria-label={showFields ? `Hide fields ${type.name}` : `Fields ${type.name}`}
          onClick={() => setShowFields((s) => !s)}
        >
          {showFields ? 'Hide fields' : 'Fields'}
        </Button>
        <Button
          variant="ghost"
          icon={IconCopy}
          aria-label={`Duplicate ${type.name}`}
          disabled={duplicate.isPending}
          onClick={() =>
            duplicate.mutate({ path: { world_id: worldId, type_id: type.id } })
          }
        >
          Duplicate
        </Button>
        {!type.is_builtin && (
          <>
            <Button
              variant="danger"
              icon={IconTrash}
              aria-label={`Delete type ${type.name}`}
              disabled={remove.isPending}
              onClick={() => setConfirmingDelete(true)}
            >
              Delete
            </Button>
            <ConfirmDialog
              open={confirmingDelete}
              onOpenChange={setConfirmingDelete}
              title={`Delete type ${type.name}?`}
              description="This cannot be undone."
              confirmLabel="Delete"
              danger
              busy={remove.isPending}
              onConfirm={() =>
                remove.mutate({ path: { world_id: worldId, type_id: type.id } })
              }
            />
          </>
        )}
      </div>
      <ErrorText>{failed ? errorDetail(failed.error, 'Type update failed') : null}</ErrorText>
      {showFields && (
        <div className="pop-in">
          <FieldDefinitionsEditor worldId={worldId} typeId={type.id} />
        </div>
      )}
    </Card>
  )
}

function NewTypeForm({
  worldId,
  existingColors,
}: {
  worldId: string
  existingColors: string[]
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState('')
  const [color, setColor] = useState('')
  const [icon, setIcon] = useState('box')
  const [nameError, setNameError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const effectiveColor = color || nextDefaultColor(existingColors)
  const create = useMutation({
    ...createEntityTypeMutation(),
    onSuccess: async () => {
      setName('')
      setColor('')
      setIcon('box')
      toast.success('Type created')
      await queryClient.invalidateQueries({
        queryKey: listEntityTypesQueryKey({ path: { world_id: worldId } }),
      })
    },
  })
  return (
    <Card>
      <form
        className="flex flex-wrap items-end gap-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          const error = requiredError('New type', name)
          setNameError(error)
          if (error) {
            nameRef.current?.focus()
            return
          }
          create.mutate({
            path: { world_id: worldId },
            body: { name: name.trim(), icon, color: effectiveColor },
          })
        }}
      >
        <div className="grow">
          <Label htmlFor="new-type-name">New type</Label>
          <Input
            id="new-type-name"
            ref={nameRef}
            required
            placeholder="e.g. Deity"
            maxLength={100}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setNameError(null)
            }}
            error={!!nameError}
            aria-describedby={nameError ? 'new-type-name-error' : undefined}
          />
          <ErrorText id="new-type-name-error">{nameError}</ErrorText>
        </div>
        <div>
          <Label>Icon</Label>
          <IconPicker value={icon} onChange={setIcon} />
        </div>
        <div>
          <Label htmlFor="new-type-color">Color</Label>
          <ColorSwatchPicker id="new-type-color" value={effectiveColor} onChange={setColor} />
        </div>
        <Button type="submit" disabled={create.isPending}>
          Create type
        </Button>
      </form>
      <ErrorText>
        {create.isError ? errorDetail(create.error, 'Could not create type') : null}
      </ErrorText>
    </Card>
  )
}
