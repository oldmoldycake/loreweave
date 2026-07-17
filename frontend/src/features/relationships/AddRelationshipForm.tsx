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
import { labelOptions, NUMERIC_FIELD_ERROR, numericFieldsAreValid } from './labels'
import RelationshipDetailFields from './RelationshipDetailFields'
import { dateDraftToCreate, EMPTY_DATES } from '../dates/dates'
import { useActiveCalendar } from '../calendars/useCalendars'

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
  const { calendar } = useActiveCalendar(worldId)
  const [optionIdx, setOptionIdx] = useState('0')
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null)
  const [showDetails, setShowDetails] = useState(false)
  const [note, setNote] = useState('')
  const [weight, setWeight] = useState('')
  const [tags, setTags] = useState('')
  const [dates, setDates] = useState(EMPTY_DATES)
  const [formError, setFormError] = useState<string | null>(null)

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
    if (!numericFieldsAreValid(dates, weight)) {
      setFormError(NUMERIC_FIELD_ERROR)
      return
    }
    setFormError(null)
    create.mutate({
      path: { world_id: worldId },
      body: {
        relationship_type_id: opt.typeId,
        source_entity_id: opt.inverse ? picked.id : entityId,
        target_entity_id: opt.inverse ? entityId : picked.id,
        ...dateDraftToCreate(dates),
        note: note || '',
        weight: toInt(weight),
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      },
    })
  }

  return (
    <div className="space-y-2 rounded border border-hairline bg-ink/5 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-ink-muted">This entity is…</span>
        <select
          aria-label="relationship label"
          className="rounded border border-hairline bg-ground px-2 py-1 text-sm text-ink"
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
          <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-sm text-primary">
            {picked.name}
            <button
              type="button"
              aria-label="clear entity"
              className="text-primary/60 hover:text-primary"
              onClick={() => setPicked(null)}
            >
              ×
            </button>
          </span>
        ) : (
          <input
            className="rounded border border-hairline px-2 py-1 text-sm"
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
              className="rounded-full border border-hairline px-2 py-0.5 text-xs hover:bg-ink/10"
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
        className="text-xs text-ink-muted underline"
        onClick={() => setShowDetails((s) => !s)}
      >
        {showDetails ? 'hide details' : 'dates, note, weight, tags…'}
      </button>
      {showDetails && (
        <div className="space-y-2">
          <RelationshipDetailFields
            dates={dates}
            onDatesChange={setDates}
            note={note}
            onNoteChange={setNote}
            notePlaceholder="markdown note…"
            weight={weight}
            onWeightChange={setWeight}
            tags={tags}
            onTagsChange={setTags}
            calendar={calendar}
          />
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
        {formError ??
          (create.isError ? errorDetail(create.error, 'Could not add relationship') : null)}
      </ErrorText>
    </div>
  )
}
