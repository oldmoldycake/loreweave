import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { searchWorld } from '../../api/generated/sdk.gen'
import {
  createEntityMutation,
  getEntityOptions,
  getEntityVersionOptions,
  listEntitiesQueryKey,
  listEntityTypesOptions,
  listFieldDefinitionsOptions,
  updateEntityMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { EntityOut, EntityVersionOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Callout,
  Card,
  ErrorText,
  Input,
  Label,
  PageError,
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
import { savedAt } from './versions'
import { requiredError } from '../forms/validation'

/** What the form starts with. Fields it has now, but not back then, become
 * empty; the ones of a deleted type are gone, so then the type stays. */
function startFromVersion(entity: EntityOut, version: EntityVersionOut) {
  const { entity_type_id, custom_fields, ...rest } = version
  if (entity_type_id === null) return { ...entity, ...rest }
  const cleared = Object.fromEntries(Object.keys(entity.custom_fields).map((id) => [id, null]))
  return { ...entity, ...rest, entity_type_id, custom_fields: { ...cleared, ...custom_fields } }
}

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

  const [searchParams] = useSearchParams()
  // Restoring an old version is an edit that starts from what it said: that
  // way there's something to be done about what isn't possible anymore, like
  // a select option that has been removed since.
  const versionNumber = mode === 'edit' ? searchParams.get('version') : null
  const version = useQuery({
    ...getEntityVersionOptions({
      path: { world_id: worldId!, entity_id: entityId ?? '', number: Number(versionNumber) },
    }),
    enabled: versionNumber !== null,
  })
  const start = useMemo(() => {
    if (versionNumber === null || !existing.data) return existing.data
    return version.data && startFromVersion(existing.data, version.data)
  }, [versionNumber, existing.data, version.data])

  const [typeId, setTypeId] = useState('')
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
    if (mode === 'edit' && start) {
      setTypeId(start.entity_type_id)
      setName(start.name)
      setSummary(start.summary)
      setBody(start.body)
      setDevNotes(start.dev_notes)
      setDates(dateDraftFrom(start))
    }
  }, [mode, start])

  useEffect(() => {
    if (mode === 'create' && !typeId && types.data?.length) setTypeId(types.data[0].id)
  }, [mode, typeId, types.data])

  // Seed field drafts: create pre-fills config.default presets (frontend
  // concern — the server never auto-writes them); edit loads stored values.
  useEffect(() => {
    if (!definitions.data) return
    if (mode === 'create') {
      setFieldDraft(defaultDraft(definitions.data))
    } else if (start) {
      setFieldDraft(draftFromEntity(definitions.data, start.custom_fields))
    }
  }, [mode, definitions.data, start])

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

  if (mode === 'edit' && (existing.isPending || (versionNumber !== null && version.isPending))) {
    return <SkeletonDetail />
  }
  if (version.isError) {
    return (
      <PageError
        message={errorDetail(version.error, 'Could not load this version')}
        action={{
          label: 'Back to its history',
          to: `/worlds/${worldId}/entities/${entityId}/history`,
        }}
      />
    )
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <h1 className="mb-4 font-display text-2xl font-semibold text-ink">
        {mode === 'create' ? 'New entity' : `Edit ${existing.data?.name ?? ''}`}
      </h1>
      {version.data && (
        <Callout className="space-y-1 text-sm text-ink">
          <p>
            This is version {version.data.number}, from {savedAt(version.data.created_at)}. Save to
            restore it.
          </p>
          <p className="text-ink-muted">
            Tags, images and relationships stay as they are now.
            {version.data.entity_type_id === null &&
              ' So do the type and its fields, because the type it had back then was deleted.'}
          </p>
        </Callout>
      )}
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
              Dated entities appear on the timeline.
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
