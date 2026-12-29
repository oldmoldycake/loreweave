import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router'
import {
  IconChevronRight,
  IconCopy,
  IconDeviceFloppy,
  IconListDetails,
  IconTrash,
} from '@tabler/icons-react'
import {
  createEntityTypeMutation,
  deleteEntityTypeMutation,
  duplicateEntityTypeMutation,
  listEntityTypesOptions,
  listEntityTypesQueryKey,
  listFieldDefinitionsOptions,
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
import { ICON_CATALOG } from './iconCatalog'
import { IconPicker } from './IconPicker'
import RelationshipTypesSection from './RelationshipTypesSection'

const ICON_BY_NAME = new Map(ICON_CATALOG.map((i) => [i.name, i.Icon]))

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
  const [expanded, setExpanded] = useState(false)
  const [showFields, setShowFields] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  // Doubles as a prefetch: the collapsed row shows the count and the field
  // editor reuses this exact cache entry the moment "Fields" opens.
  const fields = useQuery(
    listFieldDefinitionsOptions({ path: { world_id: worldId, type_id: type.id } }),
  )
  const fieldCount = fields.data?.length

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
  const failed = [update, duplicate].find((m) => m.isError)
  const dirty = name !== type.name || icon !== type.icon || color !== type.color
  const RowIcon = ICON_BY_NAME.get(type.icon)
  const editorId = `type-editor-${type.id}`

  return (
    <Card padding="sm">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-label={`Edit type ${type.name}`}
          aria-expanded={expanded}
          aria-controls={editorId}
          onClick={() => setExpanded((s) => !s)}
          className="flex min-w-0 grow items-center gap-2.5 rounded py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <IconChevronRight
            size={14}
            aria-hidden
            className={`shrink-0 text-ink-faint transition-transform motion-reduce:transition-none ${expanded ? 'rotate-90' : ''}`}
          />
          <span
            className="size-3.5 shrink-0 rounded-full"
            style={{ backgroundColor: type.color }}
            aria-hidden
          />
          {RowIcon && <RowIcon size={16} aria-hidden className="shrink-0 text-ink-muted" />}
          <span className="truncate font-medium text-ink">{type.name}</span>
          {type.is_builtin && (
            <span className="shrink-0 text-xs text-ink-faint">built-in</span>
          )}
          {fieldCount !== undefined && (
            <span className="shrink-0 text-xs text-ink-faint">
              · {fieldCount} field{fieldCount === 1 ? '' : 's'}
            </span>
          )}
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            icon={IconListDetails}
            aria-label={showFields ? `Hide fields ${type.name}` : `Fields ${type.name}`}
            onClick={() => setShowFields((s) => !s)}
          >
            Fields
          </Button>
          <Button
            variant="ghost"
            size="sm"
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
                size="sm"
                icon={IconTrash}
                aria-label={`Delete type ${type.name}`}
                disabled={remove.isPending}
                onClick={() => setConfirmingDelete(true)}
              >
                Delete
              </Button>
              <ConfirmDialog
                open={confirmingDelete}
                onOpenChange={(open) => {
                  setConfirmingDelete(open)
                  remove.reset()
                }}
                title={`Delete type ${type.name}?`}
                description="This cannot be undone."
                confirmLabel="Delete"
                danger
                busy={remove.isPending}
                onConfirm={() =>
                  remove.mutate({ path: { world_id: worldId, type_id: type.id } })
                }
              >
                <ErrorText>
                  {remove.isError ? errorDetail(remove.error, 'Could not delete this type') : null}
                </ErrorText>
              </ConfirmDialog>
            </>
          )}
        </div>
      </div>
      {expanded && (
        <div
          id={editorId}
          className="pop-in mt-3 flex flex-wrap items-end gap-3 border-t border-hairline pt-3"
        >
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
          {/* Reserve the slot so the row doesn't jump when Save appears on dirty. */}
          <Button
            icon={IconDeviceFloppy}
            aria-label={`Save type ${name}`}
            className={dirty ? '' : 'invisible'}
            disabled={!dirty || update.isPending || !name.trim() || !icon.trim()}
            onClick={() =>
              update.mutate({
                path: { world_id: worldId, type_id: type.id },
                body: { name: name.trim(), icon: icon.trim(), color },
              })
            }
          >
            Save
          </Button>
        </div>
      )}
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
