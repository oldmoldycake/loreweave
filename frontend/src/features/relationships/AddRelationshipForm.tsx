import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconChevronRight } from '@tabler/icons-react'
import {
  createRelationshipMutation,
  listRelationshipsQueryKey,
  searchWorldOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import type { RelationshipTypeOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Button, Chip, ErrorText, Input, Select, useToast } from '../../components/ui'
import { labelOptions, numericFieldsError, optionKey } from './labels'
import NewRelationshipTypeForm from './NewRelationshipTypeForm'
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
  const toast = useToast()
  const options = useMemo(() => labelOptions(types), [types])
  const { calendar } = useActiveCalendar(worldId)
  const [pickedLabel, setPickedLabel] = useState('')
  const opt = options.find((o) => optionKey(o) === pickedLabel) ?? options[0]
  const [creatingType, setCreatingType] = useState(false)
  const newTypeButton = useRef<HTMLButtonElement>(null)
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
      toast.success('Relationship added')
      onDone()
    },
  })

  const submit = () => {
    if (!opt || !picked || create.isPending) return
    const error = numericFieldsError(dates, weight)
    setFormError(error)
    if (error) return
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
    <div className="pop-in space-y-2 rounded border border-hairline bg-ink/5 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-ink-muted">This entity is…</span>
        <Select
          size="sm"
          aria-label="relationship label"
          items={options.map((o) => ({ value: optionKey(o), label: o.label }))}
          value={opt ? optionKey(opt) : ''}
          onValueChange={setPickedLabel}
        />
        {picked ? (
          <Chip selected onRemove={() => setPicked(null)}>
            {picked.name}
          </Chip>
        ) : (
          <div className="w-48">
            <Input
              placeholder="find an entity…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        )}
        <Button
          ref={newTypeButton}
          size="sm"
          variant="ghost"
          aria-expanded={creatingType}
          onClick={() => setCreatingType((s) => !s)}
        >
          New type
        </Button>
      </div>
      {creatingType && (
        <div className="rounded border border-hairline bg-surface p-3">
          <NewRelationshipTypeForm
            worldId={worldId}
            onCreated={(type) => {
              setPickedLabel(type.id) // as read from this entity
              setCreatingType(false)
              newTypeButton.current?.focus()
            }}
          />
        </div>
      )}
      {!picked && (results.data ?? []).length > 0 && (
        <div className="flex flex-wrap gap-1">
          {(results.data ?? []).map((r) => (
            <Chip
              key={r.id}
              onClick={() => {
                setPicked({ id: r.id, name: r.name })
                setSearch('')
              }}
            >
              {r.name}
            </Chip>
          ))}
        </div>
      )}
      <button
        type="button"
        className="flex items-center gap-1 rounded text-xs text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        onClick={() => setShowDetails((s) => !s)}
      >
        <IconChevronRight
          size={12}
          aria-hidden
          className={`transition-transform motion-reduce:transition-none ${showDetails ? 'rotate-90' : ''}`}
        />
        {showDetails ? 'hide details' : 'Add details — dates, note, weight, tags'}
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
