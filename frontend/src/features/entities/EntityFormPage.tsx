import { useCallback, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { searchWorld } from '../../api/generated/sdk.gen'
import {
  createEntityMutation,
  getEntityOptions,
  listEntitiesQueryKey,
  listEntityTypesOptions,
  listFieldDefinitionsOptions,
  updateEntityMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  ErrorText,
  Input,
  Label,
  Select,
  SkeletonDetail,
  Textarea,
  useToast,
} from '../../components/ui'
import CustomFieldInputs from '../fields/CustomFieldInputs'
import MarkdownEditor from '../editor/MarkdownEditor'
import {
  defaultDraft,
  draftFromEntity,
  draftToPatch,
  draftToPayload,
  NUMBER_FIELD_ERROR,
  numberFieldsAreValid,
  type FieldDraft,
} from '../fields/fieldValues'
import DateRangeFields from '../dates/DateRangeFields'
import {
  DATE_FIELD_ERROR,
  dateDraftFrom,
  dateDraftToCreate,
  dateDraftToPatch,
  datesAreValid,
  EMPTY_DATES,
} from '../dates/dates'
import { useActiveCalendar } from '../calendars/useCalendars'
import { requiredError } from '../forms/validation'

export default function EntityFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { worldId, entityId } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const { calendar } = useActiveCalendar(worldId)

  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  const existing = useQuery({
    ...getEntityOptions({ path: { world_id: worldId!, entity_id: entityId ?? '' } }),
    enabled: mode === 'edit',
  })

  const [typeId, setTypeId] = useState('')
  const [searchParams] = useSearchParams()
  const [name, setName] = useState(
    mode === 'create' ? (searchParams.get('name') ?? '') : '',
  )
  const [summary, setSummary] = useState('')
  const [body, setBody] = useState('')
  const [devNotes, setDevNotes] = useState('')
  const [fieldDraft, setFieldDraft] = useState<FieldDraft>({})
  const [dates, setDates] = useState(EMPTY_DATES)
  const [formError, setFormError] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  const definitions = useQuery({
    ...listFieldDefinitionsOptions({
      path: { world_id: worldId!, type_id: typeId },
    }),
    enabled: typeId !== '',
  })

  useEffect(() => {
    if (mode === 'edit' && existing.data) {
      setTypeId(existing.data.entity_type_id)
      setName(existing.data.name)
      setSummary(existing.data.summary)
      setBody(existing.data.body)
      setDevNotes(existing.data.dev_notes)
      setDates(dateDraftFrom(existing.data))
    }
  }, [mode, existing.data])

  useEffect(() => {
    if (mode === 'create' && !typeId && types.data?.length) setTypeId(types.data[0].id)
  }, [mode, typeId, types.data])

  // Seed field drafts: create pre-fills config.default presets (frontend
  // concern — the server never auto-writes them); edit loads stored values.
  useEffect(() => {
    if (!definitions.data) return
    if (mode === 'create') {
      setFieldDraft(defaultDraft(definitions.data))
    } else if (existing.data) {
      setFieldDraft(draftFromEntity(definitions.data, existing.data.custom_fields))
    }
  }, [mode, definitions.data, existing.data])

  const afterSave = async (id: string) => {
    await queryClient.invalidateQueries({
      queryKey: listEntitiesQueryKey({ path: { world_id: worldId! } }),
    })
    navigate(`/worlds/${worldId}/entities/${id}`)
  }
  const create = useMutation({
    ...createEntityMutation(),
    onSuccess: (e) => {
      toast.success('Entity created')
      return afterSave(e.id)
    },
  })
  const update = useMutation({
    ...updateEntityMutation(),
    onSuccess: (e) => {
      toast.success('Entity saved')
      return afterSave(e.id)
    },
  })
  const active = mode === 'create' ? create : update

  const searchNames = useCallback(
    async (q: string) => {
      const res = await searchWorld({
        path: { world_id: worldId! },
        query: { q },
        throwOnError: true,
      })
      return res.data.map((r) => r.name)
    },
    [worldId],
  )

  if (mode === 'edit' && existing.isPending) {
    return <SkeletonDetail />
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <h1 className="mb-4 font-display text-2xl font-semibold text-ink">
        {mode === 'create' ? 'New entity' : `Edit ${existing.data?.name ?? ''}`}
      </h1>
      <Card>
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            const nameErr = requiredError('Name', name)
            setNameError(nameErr)
            if (nameErr) {
              nameRef.current?.focus()
              return
            }
            // Non-finite parses (e.g. 1e400 → Infinity) JSON-serialize to null —
            // the clear-sentinel — so they must never reach a payload.
            if (!numberFieldsAreValid(definitions.data ?? [], fieldDraft)) {
              setFormError(NUMBER_FIELD_ERROR)
              return
            }
            if (!datesAreValid(dates)) {
              setFormError(DATE_FIELD_ERROR)
              return
            }
            setFormError(null)
            const customFields =
              mode === 'create'
                ? draftToPayload(fieldDraft)
                : draftToPatch(fieldDraft, existing.data?.custom_fields ?? {})
            const fields = {
              entity_type_id: typeId,
              name,
              summary,
              body,
              dev_notes: devNotes,
              custom_fields: customFields,
              ...(mode === 'create' ? dateDraftToCreate(dates) : dateDraftToPatch(dates)),
            }
            if (mode === 'create') create.mutate({ path: { world_id: worldId! }, body: fields })
            else
              update.mutate({
                path: { world_id: worldId!, entity_id: entityId! },
                body: fields,
              })
          }}
        >
          {types.isError && (
            <ErrorText>Could not load entity types — try reloading.</ErrorText>
          )}
          {mode === 'edit' && existing.isError && (
            <ErrorText>Could not load this entity — try reloading.</ErrorText>
          )}
          <div>
            <Label htmlFor="type">Type</Label>
            <Select
              id="type"
              items={(types.data ?? []).map((t) => ({ value: t.id, label: t.name }))}
              value={typeId || null}
              onValueChange={setTypeId}
              placeholder="Choose a type"
            />
          </div>
          <div>
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              ref={nameRef}
              required
              maxLength={200}
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setNameError(null)
              }}
              error={!!nameError}
              aria-describedby={nameError ? 'name-error' : undefined}
            />
            <ErrorText id="name-error">{nameError}</ErrorText>
          </div>
          <div>
            <Label htmlFor="summary">Summary</Label>
            <Input id="summary" maxLength={1000} value={summary} onChange={(e) => setSummary(e.target.value)} />
          </div>
          <div>
            <Label>In-world dates</Label>
            <DateRangeFields dates={dates} onChange={setDates} calendar={calendar} />
            <p className="mt-1 text-xs text-ink-faint">
              Year, month, day — leave blank for unknown. Dated entities appear on the timeline.
            </p>
          </div>
          <CustomFieldInputs
            worldId={worldId!}
            definitions={definitions.data ?? []}
            draft={fieldDraft}
            onChange={(id, value) => setFieldDraft((d) => ({ ...d, [id]: value }))}
          />
          <div>
            <span className="mb-1 block font-display text-sm font-medium text-ink-muted">
              Body (markdown)
            </span>
            <div id="body">
              <MarkdownEditor
                value={body}
                onChange={setBody}
                search={searchNames}
                ariaLabel="Body (markdown)"
              />
              <p className="mt-1 text-xs text-ink-faint">
                Type [[ to link another entity; [[Name|display]] shows custom text.
              </p>
            </div>
          </div>
          <div>
            <Label htmlFor="dev_notes">Dev notes (private, non-canon)</Label>
            <Textarea
              id="dev_notes"
              rows={4}
              tone="note"
              value={devNotes}
              onChange={(e) => setDevNotes(e.target.value)}
            />
          </div>
          <ErrorText>
            {formError ?? (active.isError ? errorDetail(active.error) : null)}
          </ErrorText>
          <div className="flex gap-2">
            <Button
              type="submit"
              disabled={
                active.isPending || !types.data?.length || (mode === 'edit' && !existing.data)
              }
            >
              {active.isPending ? 'Saving…' : 'Save'}
            </Button>
            <Button type="button" variant="ghost" onClick={() => navigate(-1)}>
              Cancel
            </Button>
          </div>
        </form>
      </Card>
    </div>
  )
}
