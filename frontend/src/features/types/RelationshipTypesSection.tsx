import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteRelationshipTypeMutation,
  listRelationshipTypesOptions,
  listRelationshipTypesQueryKey,
  updateRelationshipTypeMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { RelationshipTypeOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText } from '../../components/ui'

export default function RelationshipTypesSection({ worldId }: { worldId: string }) {
  const types = useQuery(listRelationshipTypesOptions({ path: { world_id: worldId } }))
  return (
    <section className="space-y-3" aria-label="relationship types">
      <h2 className="text-sm font-semibold tracking-wide text-stone-500 uppercase">
        Relationship types
      </h2>
      {types.isError && (
        <ErrorText>{errorDetail(types.error, 'Could not load relationship types')}</ErrorText>
      )}
      <Card>
        <ul className="space-y-2">
          {(types.data ?? []).map((t) =>
            t.is_builtin ? (
              <li key={t.id} className="flex items-center gap-2 text-sm text-stone-500">
                <span>{t.forward_label}</span>
                {t.is_directional && <span className="text-stone-300">⇄ {t.inverse_label}</span>}
                <span className="ml-auto text-xs text-stone-300">built-in</span>
              </li>
            ) : (
              <CustomTypeRow key={t.id} worldId={worldId} type={t} />
            ),
          )}
        </ul>
      </Card>
      <p className="text-xs text-stone-400">
        Built-in relationship types can't be renamed or deleted; direction flags are
        fixed at creation. New custom types are created from the relationship form on
        any entity page.
      </p>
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
  const [forward, setForward] = useState(type.forward_label)
  const [inverse, setInverse] = useState(type.inverse_label)
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listRelationshipTypesQueryKey({ path: { world_id: worldId } }),
    })
  const update = useMutation({ ...updateRelationshipTypeMutation(), onSuccess: invalidate })
  const remove = useMutation({ ...deleteRelationshipTypeMutation(), onSuccess: invalidate })
  const dirty =
    forward !== type.forward_label ||
    (type.is_directional && inverse !== type.inverse_label)
  const failed = [update, remove].find((m) => m.isError)

  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <input
        aria-label={`forward label ${type.key}`}
        className="rounded border border-stone-300 px-2 py-1 text-sm"
        maxLength={100}
        value={forward}
        onChange={(e) => setForward(e.target.value)}
      />
      {type.is_directional && (
        <input
          aria-label={`inverse label ${type.key}`}
          className="rounded border border-stone-300 px-2 py-1 text-sm"
          maxLength={100}
          value={inverse}
          onChange={(e) => setInverse(e.target.value)}
        />
      )}
      {!type.is_directional && <span className="text-xs text-stone-400">symmetric</span>}
      {dirty && (
        <Button
          disabled={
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
      )}
      <button
        type="button"
        aria-label={`delete relationship type ${type.key}`}
        className="ml-auto text-stone-300 hover:text-red-600"
        disabled={remove.isPending}
        onClick={() => {
          if (window.confirm(`Delete relationship type "${type.forward_label}"?`))
            remove.mutate({ path: { world_id: worldId, type_id: type.id } })
        }}
      >
        Delete
      </button>
      <ErrorText>
        {failed ? errorDetail(failed.error, 'Relationship-type update failed') : null}
      </ErrorText>
    </li>
  )
}
