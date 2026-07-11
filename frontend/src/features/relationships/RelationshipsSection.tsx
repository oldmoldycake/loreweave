import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import {
  deleteRelationshipMutation,
  listRelationshipsOptions,
  listRelationshipsQueryKey,
  listRelationshipTypesOptions,
  updateRelationshipMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { RelationshipOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Button, ErrorText } from '../../components/ui'
import AddRelationshipForm from './AddRelationshipForm'
import { fmtDateRange, otherEnd, relationshipLabel } from './labels'

export default function RelationshipsSection({
  worldId,
  entityId,
}: {
  worldId: string
  entityId: string
}) {
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)

  const rels = useQuery(
    listRelationshipsOptions({
      path: { world_id: worldId },
      query: { entity: entityId, limit: 200 },
    }),
  )
  const types = useQuery(listRelationshipTypesOptions({ path: { world_id: worldId } }))

  const remove = useMutation({
    ...deleteRelationshipMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: listRelationshipsQueryKey({ path: { world_id: worldId } }),
      })
    },
  })

  const typesById = useMemo(
    () => new Map((types.data ?? []).map((t) => [t.id, t])),
    [types.data],
  )

  const groups = useMemo(() => {
    const map = new Map<string, RelationshipOut[]>()
    for (const rel of rels.data?.items ?? []) {
      const label = relationshipLabel(rel, typesById, entityId)
      map.set(label, [...(map.get(label) ?? []), rel])
    }
    return [...map.entries()]
  }, [rels.data, typesById, entityId])

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold tracking-wide text-stone-500 uppercase">
          Relationships
        </h2>
        {!adding && (
          <Button variant="ghost" onClick={() => setAdding(true)}>
            Add relationship
          </Button>
        )}
      </div>
      {adding && types.data && (
        <AddRelationshipForm
          worldId={worldId}
          entityId={entityId}
          types={types.data}
          onDone={() => setAdding(false)}
        />
      )}
      {rels.isError && (
        <ErrorText>{errorDetail(rels.error, 'Could not load relationships')}</ErrorText>
      )}
      {groups.length === 0 && !rels.isPending && !adding && (
        <p className="text-sm text-stone-400">No relationships yet.</p>
      )}
      {groups.map(([label, items]) => (
        <div key={label}>
          <h3 className="mb-1 text-sm font-medium text-stone-600">{label}</h3>
          <ul className="space-y-1">
            {items.map((rel) => {
              const other = otherEnd(rel, entityId)
              const range = fmtDateRange(rel)
              return (
                <li
                  key={rel.id}
                  className="flex flex-wrap items-center gap-2 rounded border border-stone-100 px-2 py-1 text-sm"
                >
                  <Link
                    to={`/worlds/${worldId}/entities/${other.id}`}
                    className="font-medium text-indigo-700 hover:underline"
                  >
                    {other.name}
                  </Link>
                  {range && <span className="text-xs text-stone-400">{range}</span>}
                  {rel.weight != null && (
                    <span className="text-xs text-stone-400">w{rel.weight}</span>
                  )}
                  {rel.tags.map((t) => (
                    <span
                      key={t.id}
                      className="rounded-full bg-stone-100 px-1.5 text-xs text-stone-500"
                    >
                      #{t.name}
                    </span>
                  ))}
                  {rel.note && (
                    <span className="text-xs text-stone-400 italic" title={rel.note}>
                      note
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`edit relationship ${other.name}`}
                    className="ml-auto text-stone-300 hover:text-stone-700"
                    onClick={() =>
                      setEditingId((cur) => (cur === rel.id ? null : rel.id))
                    }
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    aria-label={`remove relationship ${other.name}`}
                    className="text-stone-300 hover:text-red-600"
                    disabled={remove.isPending}
                    onClick={() =>
                      remove.mutate({
                        path: { world_id: worldId, relationship_id: rel.id },
                      })
                    }
                  >
                    ×
                  </button>
                  {editingId === rel.id && (
                    <EditRelationshipForm
                      worldId={worldId}
                      rel={rel}
                      onDone={() => setEditingId(null)}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
      <ErrorText>
        {remove.isError ? errorDetail(remove.error, 'Could not remove relationship') : null}
      </ErrorText>
    </div>
  )
}

function EditRelationshipForm({
  worldId,
  rel,
  onDone,
}: {
  worldId: string
  rel: RelationshipOut
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const [note, setNote] = useState(rel.note)
  const [weight, setWeight] = useState(rel.weight == null ? '' : String(rel.weight))
  const [tags, setTags] = useState(rel.tags.map((t) => t.name).join(', '))
  const [dates, setDates] = useState({
    sy: rel.start_year == null ? '' : String(rel.start_year),
    sm: rel.start_month == null ? '' : String(rel.start_month),
    sd: rel.start_day == null ? '' : String(rel.start_day),
    ey: rel.end_year == null ? '' : String(rel.end_year),
    em: rel.end_month == null ? '' : String(rel.end_month),
    ed: rel.end_day == null ? '' : String(rel.end_day),
  })

  const update = useMutation({
    ...updateRelationshipMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: listRelationshipsQueryKey({ path: { world_id: worldId } }),
      })
      onDone()
    },
  })

  // Dates and weight are nullable server-side: explicit null clears them.
  const toIntOrNull = (v: string): number | null => (v.trim() === '' ? null : Number(v))

  const save = () =>
    update.mutate({
      path: { world_id: worldId, relationship_id: rel.id },
      body: {
        start_year: toIntOrNull(dates.sy),
        start_month: toIntOrNull(dates.sm),
        start_day: toIntOrNull(dates.sd),
        end_year: toIntOrNull(dates.ey),
        end_month: toIntOrNull(dates.em),
        end_day: toIntOrNull(dates.ed),
        note,
        weight: toIntOrNull(weight),
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      },
    })

  const dateField = (key: keyof typeof dates, label: string) => (
    <input
      aria-label={label}
      className="w-16 rounded border border-stone-300 px-1.5 py-0.5 text-xs"
      value={dates[key]}
      onChange={(e) => setDates((d) => ({ ...d, [key]: e.target.value }))}
    />
  )

  return (
    <div className="mt-2 w-full space-y-2 rounded bg-stone-50 p-2">
      <div className="flex flex-wrap items-center gap-1 text-xs text-stone-500">
        from {dateField('sy', 'start year')} {dateField('sm', 'start month')}{' '}
        {dateField('sd', 'start day')} to {dateField('ey', 'end year')}{' '}
        {dateField('em', 'end month')} {dateField('ed', 'end day')}
      </div>
      <textarea
        aria-label="note"
        className="w-full rounded border border-stone-300 px-2 py-1 text-sm"
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex gap-2">
        <input
          aria-label="weight"
          className="w-20 rounded border border-stone-300 px-2 py-1 text-sm"
          placeholder="weight"
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
        />
        <input
          aria-label="tags"
          className="flex-1 rounded border border-stone-300 px-2 py-1 text-sm"
          placeholder="tags, comma separated"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
        />
      </div>
      <div className="flex items-center gap-2">
        <Button onClick={save} disabled={update.isPending}>
          Save
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <ErrorText>
        {update.isError ? errorDetail(update.error, 'Could not update relationship') : null}
      </ErrorText>
    </div>
  )
}
