import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconArrowsLeftRight, IconChevronRight, IconTrash } from '@tabler/icons-react'
import {
  deleteRelationshipTypeMutation,
  listRelationshipTypesOptions,
  listRelationshipTypesQueryKey,
  updateRelationshipTypeMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { RelationshipTypeOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  ConfirmDialog,
  ErrorText,
  IconButton,
  Input,
  SectionRule,
  useToast,
} from '../../components/ui'
import NewRelationshipTypeForm from '../relationships/NewRelationshipTypeForm'

export default function RelationshipTypesSection({ worldId }: { worldId: string }) {
  const types = useQuery(listRelationshipTypesOptions({ path: { world_id: worldId } }))
  return (
    <section className="space-y-3" aria-label="relationship types">
      <SectionRule>Relationship types</SectionRule>
      {types.isError && (
        <ErrorText>{errorDetail(types.error, 'Could not load relationship types')}</ErrorText>
      )}
      <Card>
        <ul className="space-y-2">
          {(types.data ?? []).map((t) =>
            t.is_builtin ? (
              <li key={t.id} className="flex items-center gap-2 text-sm text-ink-faint">
                <span>{t.forward_label}</span>
                {t.is_directional && (
                  <span className="flex items-center gap-1 text-ink-faint">
                    <IconArrowsLeftRight size={14} aria-hidden className="inline" />
                    {t.inverse_label}
                  </span>
                )}
                <span className="ml-auto text-xs text-ink-faint">built-in</span>
              </li>
            ) : (
              <CustomTypeRow key={t.id} worldId={worldId} type={t} />
            ),
          )}
        </ul>
      </Card>
      <p className="text-xs text-ink-faint">
        Built-in relationship types can't be renamed or deleted. For your own, whether a type
        reads the same from both ends can't be changed later.
      </p>
      <Card>
        <NewRelationshipTypeForm worldId={worldId} />
      </Card>
    </section>
  )
}

function CustomTypeRow({
  worldId,
  type,
}: {
  worldId: string
  type: RelationshipTypeOut
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [expanded, setExpanded] = useState(false)
  const [forward, setForward] = useState(type.forward_label)
  const [inverse, setInverse] = useState(type.inverse_label)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listRelationshipTypesQueryKey({ path: { world_id: worldId } }),
    })
  const update = useMutation({
    ...updateRelationshipTypeMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Relationship type saved')
    },
  })
  const remove = useMutation({
    ...deleteRelationshipTypeMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Relationship type deleted')
    },
  })
  const dirty =
    forward !== type.forward_label ||
    (type.is_directional && inverse !== type.inverse_label)
  const editorId = `rel-type-editor-${type.id}`

  return (
    <li className="space-y-2">
      <div className="flex items-center gap-2 text-sm">
        <button
          type="button"
          aria-label={`Edit relationship type ${type.key}`}
          aria-expanded={expanded}
          aria-controls={editorId}
          onClick={() => setExpanded((s) => !s)}
          className="flex min-w-0 grow items-center gap-2 rounded py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <IconChevronRight
            size={12}
            aria-hidden
            className={`shrink-0 text-ink-faint transition-transform motion-reduce:transition-none ${expanded ? 'rotate-90' : ''}`}
          />
          <span className="truncate text-ink">{type.forward_label}</span>
          {type.is_directional ? (
            <span className="flex shrink-0 items-center gap-1 text-ink-faint">
              <IconArrowsLeftRight size={14} aria-hidden className="inline" />
              {type.inverse_label}
            </span>
          ) : (
            <span className="shrink-0 text-xs text-ink-faint">symmetric</span>
          )}
        </button>
        <IconButton
          size="sm"
          label={`delete relationship type ${type.key}`}
          icon={IconTrash}
          variant="ghost-danger"
          className="ml-auto shrink-0"
          disabled={remove.isPending}
          onClick={() => setConfirmingDelete(true)}
        />
      </div>
      {expanded && (
        <div
          id={editorId}
          className="pop-in flex flex-wrap items-center gap-2 pl-5 text-sm"
        >
          <div className="w-40">
            <Input
              aria-label={`forward label ${type.key}`}
              maxLength={100}
              value={forward}
              onChange={(e) => setForward(e.target.value)}
            />
          </div>
          {type.is_directional && (
            <div className="w-40">
              <Input
                aria-label={`inverse label ${type.key}`}
                maxLength={100}
                value={inverse}
                onChange={(e) => setInverse(e.target.value)}
              />
            </div>
          )}
          {/* Reserve the slot so the row doesn't jump when Save appears on dirty. */}
          <Button
            className={dirty ? '' : 'invisible'}
            disabled={
              !dirty ||
              update.isPending ||
              !forward.trim() ||
              (type.is_directional && !inverse.trim())
            }
            onClick={() =>
              update.mutate({
                path: { world_id: worldId, type_id: type.id },
                // Symmetric types take one label; the server keeps them in sync.
                body: type.is_directional
                  ? { forward_label: forward, inverse_label: inverse }
                  : { forward_label: forward },
              })
            }
          >
            Save relationship type
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={(open) => {
          setConfirmingDelete(open)
          remove.reset()
        }}
        title={`Delete relationship type ${type.forward_label}?`}
        description="This fails if any relationships still use it."
        confirmLabel="Delete"
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate({ path: { world_id: worldId, type_id: type.id } })}
      >
        <ErrorText>
          {remove.isError ? errorDetail(remove.error, 'Could not delete this type') : null}
        </ErrorText>
      </ConfirmDialog>
      <ErrorText>
        {update.isError ? errorDetail(update.error, 'Relationship-type update failed') : null}
      </ErrorText>
    </li>
  )
}
