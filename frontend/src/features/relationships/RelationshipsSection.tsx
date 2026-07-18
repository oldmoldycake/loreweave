import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { IconLink, IconPencil, IconX } from '@tabler/icons-react'
import {
  deleteRelationshipMutation,
  listRelationshipsOptions,
  listRelationshipsQueryKey,
  listRelationshipTypesOptions,
  updateRelationshipMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { RelationshipOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Button, ErrorText, IconButton, SectionRule, SkeletonRows, useToast } from '../../components/ui'
import AddRelationshipForm from './AddRelationshipForm'
import {
  fmtDateRange,
  NUMERIC_FIELD_ERROR,
  numericFieldsAreValid,
  otherEnd,
  relationshipLabel,
} from './labels'
import RelationshipDetailFields from './RelationshipDetailFields'
import { dateDraftToPatch } from '../dates/dates'
import type { CalendarDef } from '../calendars/engine'
import { useActiveCalendar } from '../calendars/useCalendars'

export default function RelationshipsSection({
  worldId,
  entityId,
  canEdit = true,
}: {
  worldId: string
  entityId: string
  canEdit?: boolean
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const { calendar } = useActiveCalendar(worldId)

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
      toast.success('Relationship removed')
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
      <SectionRule
        action={
          canEdit && !adding ? (
            <Button variant="ghost" onClick={() => setAdding(true)}>
              Add relationship
            </Button>
          ) : undefined
        }
      >
        Relationships
      </SectionRule>
      {canEdit && adding && types.data && (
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
      {rels.isPending && <SkeletonRows count={3} />}
      {groups.length === 0 && !rels.isPending && !adding && (
        <div className="rounded border border-dashed border-hairline px-4 py-6 text-center">
          <IconLink size={22} aria-hidden className="mx-auto mb-1.5 text-ink-faint" />
          <p className="text-sm text-ink-muted">
            No relationships yet — add one to weave this entity into the world.
          </p>
        </div>
      )}
      {groups.map(([label, items]) => (
        <div key={label}>
          <h3 className="mb-1 font-display text-sm font-medium text-ink-muted">{label}</h3>
          <ul className="space-y-1">
            {items.map((rel) => {
              const other = otherEnd(rel, entityId)
              const range = fmtDateRange(rel, calendar)
              return (
                <li
                  key={rel.id}
                  className="flex flex-wrap items-center gap-2 rounded border border-hairline px-2 py-1 text-sm"
                >
                  <span aria-hidden className="thread-rule inline-block h-px w-4 shrink-0" />
                  <Link
                    to={`/worlds/${worldId}/entities/${other.id}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {other.name}
                  </Link>
                  {range && <span className="text-xs text-ink-faint">{range}</span>}
                  {rel.weight != null && (
                    <span className="text-xs text-ink-faint">w{rel.weight}</span>
                  )}
                  {rel.tags.map((t) => (
                    <span
                      key={t.id}
                      className="rounded-full bg-ink/5 px-1.5 text-xs text-ink-faint"
                    >
                      #{t.name}
                    </span>
                  ))}
                  {rel.note && (
                    <span className="text-xs text-ink-faint italic" title={rel.note}>
                      note
                    </span>
                  )}
                  {canEdit && (
                    <>
                      <IconButton
                        size="sm"
                        label={`edit relationship ${other.name}`}
                        icon={IconPencil}
                        className="ml-auto"
                        onClick={() =>
                          setEditingId((cur) => (cur === rel.id ? null : rel.id))
                        }
                      />
                      <IconButton
                        size="sm"
                        label={`remove relationship ${other.name}`}
                        icon={IconX}
                        className="hover:bg-danger/10 hover:text-danger"
                        disabled={remove.isPending}
                        onClick={() =>
                          remove.mutate({
                            path: { world_id: worldId, relationship_id: rel.id },
                          })
                        }
                      />
                    </>
                  )}
                  {editingId === rel.id && (
                    <EditRelationshipForm
                      worldId={worldId}
                      rel={rel}
                      calendar={calendar}
                      onDone={() => setEditingId(null)}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
      {rels.data && rels.data.total > rels.data.items.length && (
        <p className="text-xs text-ink-muted">
          Showing the first {rels.data.items.length} of {rels.data.total} relationships —
          open the graph to explore the rest.
        </p>
      )}
      <ErrorText>
        {remove.isError ? errorDetail(remove.error, 'Could not remove relationship') : null}
      </ErrorText>
    </div>
  )
}

function EditRelationshipForm({
  worldId,
  rel,
  calendar,
  onDone,
}: {
  worldId: string
  rel: RelationshipOut
  calendar: CalendarDef | null
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [note, setNote] = useState(rel.note)
  const [weight, setWeight] = useState(rel.weight == null ? '' : String(rel.weight))
  const [tags, setTags] = useState(rel.tags.map((t) => t.name).join(', '))
  const [dates, setDates] = useState({
    se: rel.start_era_id ?? '',
    sy: rel.start_year == null ? '' : String(rel.start_year),
    sm: rel.start_month == null ? '' : String(rel.start_month),
    sd: rel.start_day == null ? '' : String(rel.start_day),
    ee: rel.end_era_id ?? '',
    ey: rel.end_year == null ? '' : String(rel.end_year),
    em: rel.end_month == null ? '' : String(rel.end_month),
    ed: rel.end_day == null ? '' : String(rel.end_day),
  })
  const [formError, setFormError] = useState<string | null>(null)

  const update = useMutation({
    ...updateRelationshipMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: listRelationshipsQueryKey({ path: { world_id: worldId } }),
      })
      toast.success('Relationship saved')
      onDone()
    },
  })

  // Dates and weight are nullable server-side: explicit null clears them.
  const toIntOrNull = (v: string): number | null => (v.trim() === '' ? null : Number(v))

  const save = () => {
    if (!numericFieldsAreValid(dates, weight)) {
      setFormError(NUMERIC_FIELD_ERROR)
      return
    }
    setFormError(null)
    update.mutate({
      path: { world_id: worldId, relationship_id: rel.id },
      body: {
        ...dateDraftToPatch(dates),
        note,
        weight: toIntOrNull(weight),
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      },
    })
  }

  return (
    <div className="pop-in mt-2 w-full space-y-2 rounded bg-ink/5 p-2">
      <RelationshipDetailFields
        dates={dates}
        onDatesChange={setDates}
        note={note}
        onNoteChange={setNote}
        weight={weight}
        onWeightChange={setWeight}
        tags={tags}
        onTagsChange={setTags}
        calendar={calendar}
      />
      <div className="flex items-center gap-2">
        <Button onClick={save} disabled={update.isPending}>
          Save
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <ErrorText>
        {formError ??
          (update.isError ? errorDetail(update.error, 'Could not update relationship') : null)}
      </ErrorText>
    </div>
  )
}
