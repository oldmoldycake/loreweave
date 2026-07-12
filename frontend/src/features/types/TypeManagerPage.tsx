import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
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
import { Button, Card, ErrorText, Input, Label } from '../../components/ui'
import { useWorldRole } from '../worlds/useWorldRole'
import FieldDefinitionsEditor from './FieldDefinitionsEditor'
import RelationshipTypesSection from './RelationshipTypesSection'

export default function TypeManagerPage() {
  const { worldId } = useParams()
  const { canEdit } = useWorldRole(worldId)
  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))

  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-stone-900">Types & fields</h1>
        <Link
          to={`/worlds/${worldId}/entities`}
          className="text-sm text-indigo-600 hover:underline"
        >
          Back to entities
        </Link>
      </div>
      {types.isError && (
        <ErrorText>{errorDetail(types.error, 'Could not load entity types')}</ErrorText>
      )}
      {canEdit ? (
        <>
          <section className="space-y-3" aria-label="entity types">
            {(types.data ?? []).map((t) => (
              <TypeRow key={t.id} worldId={worldId!} type={t} />
            ))}
          </section>
          <NewTypeForm worldId={worldId!} />
          <RelationshipTypesSection worldId={worldId!} />
        </>
      ) : (
        <section className="space-y-2" aria-label="entity types">
          {(types.data ?? []).map((t) => (
            <div key={t.id} className="flex items-center gap-2 rounded border border-stone-200 bg-white px-3 py-2">
              <span className="h-4 w-4 rounded-full" style={{ backgroundColor: t.color }} aria-hidden />
              <span className="text-sm text-stone-800">{t.name}</span>
            </div>
          ))}
          <p className="text-xs text-stone-400">Viewers can browse types but not change them.</p>
        </section>
      )}
    </div>
  )
}

function TypeRow({ worldId, type }: { worldId: string; type: EntityTypeOut }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(type.name)
  const [icon, setIcon] = useState(type.icon)
  const [color, setColor] = useState(type.color)
  const [showFields, setShowFields] = useState(false)

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listEntityTypesQueryKey({ path: { world_id: worldId } }),
    })
  const update = useMutation({ ...updateEntityTypeMutation(), onSuccess: invalidate })
  const duplicate = useMutation({ ...duplicateEntityTypeMutation(), onSuccess: invalidate })
  const remove = useMutation({ ...deleteEntityTypeMutation(), onSuccess: invalidate })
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
          <Label htmlFor={`type-icon-${type.id}`}>Icon</Label>
          <Input
            id={`type-icon-${type.id}`}
            className="w-32"
            maxLength={50}
            value={icon}
            onChange={(e) => setIcon(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={`type-color-${type.id}`}>Color</Label>
          <input
            id={`type-color-${type.id}`}
            type="color"
            className="h-9 w-14 cursor-pointer rounded border border-stone-300"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </div>
        {dirty && (
          <Button
            disabled={update.isPending || !name.trim() || !icon.trim()}
            onClick={() =>
              update.mutate({
                path: { world_id: worldId, type_id: type.id },
                body: { name: name.trim(), icon: icon.trim(), color },
              })
            }
          >
            Save type {name}
          </Button>
        )}
        <Button variant="ghost" onClick={() => setShowFields((s) => !s)}>
          {showFields ? `Hide fields ${type.name}` : `Fields ${type.name}`}
        </Button>
        <Button
          variant="ghost"
          disabled={duplicate.isPending}
          onClick={() =>
            duplicate.mutate({ path: { world_id: worldId, type_id: type.id } })
          }
        >
          Duplicate {type.name}
        </Button>
        {!type.is_builtin && (
          <Button
            variant="ghost"
            className="text-red-600"
            disabled={remove.isPending}
            onClick={() => {
              if (window.confirm(`Delete type "${type.name}"?`))
                remove.mutate({ path: { world_id: worldId, type_id: type.id } })
            }}
          >
            Delete type {type.name}
          </Button>
        )}
      </div>
      <ErrorText>{failed ? errorDetail(failed.error, 'Type update failed') : null}</ErrorText>
      {showFields && <FieldDefinitionsEditor worldId={worldId} typeId={type.id} />}
    </Card>
  )
}

function NewTypeForm({ worldId }: { worldId: string }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [color, setColor] = useState('#6366f1')
  const create = useMutation({
    ...createEntityTypeMutation(),
    onSuccess: async () => {
      setName('')
      await queryClient.invalidateQueries({
        queryKey: listEntityTypesQueryKey({ path: { world_id: worldId } }),
      })
    },
  })
  return (
    <Card>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim())
            create.mutate({
              path: { world_id: worldId },
              body: { name: name.trim(), color },
            })
        }}
      >
        <div className="grow">
          <Label htmlFor="new-type-name">New type</Label>
          <Input
            id="new-type-name"
            placeholder="e.g. Deity"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="new-type-color">Color</Label>
          <input
            id="new-type-color"
            type="color"
            className="h-9 w-14 cursor-pointer rounded border border-stone-300"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={create.isPending || !name.trim()}>
          Create type
        </Button>
      </form>
      <ErrorText>
        {create.isError ? errorDetail(create.error, 'Could not create type') : null}
      </ErrorText>
    </Card>
  )
}
