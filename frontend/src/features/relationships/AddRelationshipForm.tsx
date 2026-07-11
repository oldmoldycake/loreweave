import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createRelationshipMutation,
  listRelationshipsQueryKey,
  searchWorldOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import type { RelationshipTypeOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Button, ErrorText } from '../../components/ui'
import { labelOptions } from './labels'

const toInt = (v: string): number | undefined => (v.trim() === '' ? undefined : Number(v))

export default function AddRelationshipForm({
  worldId,
  entityId,
  types,
  onDone,
}: {
  worldId: string
  entityId: string
  types: RelationshipTypeOut[]
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const options = useMemo(() => labelOptions(types), [types])
  const [optionIdx, setOptionIdx] = useState('0')
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null)
  const [showDetails, setShowDetails] = useState(false)
  const [note, setNote] = useState('')
  const [weight, setWeight] = useState('')
  const [tags, setTags] = useState('')
  const [dates, setDates] = useState({ sy: '', sm: '', sd: '', ey: '', em: '', ed: '' })

  const results = useQuery({
    ...searchWorldOptions({ path: { world_id: worldId }, query: { q: search } }),
    enabled: search.trim().length >= 2,
  })

  const create = useMutation({
    ...createRelationshipMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: listRelationshipsQueryKey({ path: { world_id: worldId } }),
      })
      onDone()
    },
  })

  const submit = () => {
    const opt = options[Number(optionIdx)]
    if (!opt || !picked || create.isPending) return
    create.mutate({
      path: { world_id: worldId },
      body: {
        relationship_type_id: opt.typeId,
        source_entity_id: opt.inverse ? picked.id : entityId,
        target_entity_id: opt.inverse ? entityId : picked.id,
        start_year: toInt(dates.sy), start_month: toInt(dates.sm), start_day: toInt(dates.sd),
        end_year: toInt(dates.ey), end_month: toInt(dates.em), end_day: toInt(dates.ed),
        note: note || '',
        weight: toInt(weight),
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      },
    })
  }

  const dateField = (key: keyof typeof dates, label: string) => (
    <input
      aria-label={label}
      className="w-16 rounded border border-stone-300 px-1.5 py-0.5 text-xs"
      value={dates[key]}
      onChange={(e) => setDates((d) => ({ ...d, [key]: e.target.value }))}
    />
  )

  return (
    <div className="space-y-2 rounded-md border border-stone-200 bg-stone-50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-stone-500">This entity is…</span>
        <select
          aria-label="relationship label"
          className="rounded border border-stone-300 px-2 py-1 text-sm"
          value={optionIdx}
          onChange={(e) => setOptionIdx(e.target.value)}
        >
          {options.map((o, i) => (
            <option key={`${o.typeId}-${o.inverse}`} value={String(i)}>
              {o.label}
            </option>
          ))}
        </select>
        {picked ? (
          <span className="flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-sm text-indigo-700">
            {picked.name}
            <button
              type="button"
              aria-label="clear entity"
              className="text-indigo-400 hover:text-indigo-700"
              onClick={() => setPicked(null)}
            >
              ×
            </button>
          </span>
        ) : (
          <input
            className="rounded border border-stone-300 px-2 py-1 text-sm"
            placeholder="find an entity…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
      </div>
      {!picked && (results.data ?? []).length > 0 && (
        <div className="flex flex-wrap gap-1">
          {(results.data ?? []).map((r) => (
            <button
              key={r.id}
              type="button"
              className="rounded-full border border-stone-300 px-2 py-0.5 text-xs hover:bg-stone-100"
              onClick={() => {
                setPicked({ id: r.id, name: r.name })
                setSearch('')
              }}
            >
              {r.name}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="text-xs text-stone-500 underline"
        onClick={() => setShowDetails((s) => !s)}
      >
        {showDetails ? 'hide details' : 'dates, note, weight, tags…'}
      </button>
      {showDetails && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1 text-xs text-stone-500">
            from {dateField('sy', 'start year')} {dateField('sm', 'start month')}{' '}
            {dateField('sd', 'start day')} to {dateField('ey', 'end year')}{' '}
            {dateField('em', 'end month')} {dateField('ed', 'end day')}
          </div>
          <textarea
            aria-label="note"
            className="w-full rounded border border-stone-300 px-2 py-1 text-sm"
            placeholder="markdown note…"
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
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button onClick={submit} disabled={!picked || create.isPending}>
          Add
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <ErrorText>
        {create.isError ? errorDetail(create.error, 'Could not add relationship') : null}
      </ErrorText>
    </div>
  )
}
