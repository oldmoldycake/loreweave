import { useCallback, useEffect, useRef, useState } from 'react'
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import {
  changeEntityTags,
  createEntity,
  updateEntity,
  updateEntitySlug,
} from '../../api/generated/sdk.gen'
import {
  getEntityLinksQueryKey,
  getEntityOptions,
  getEntityQueryKey,
  getEntityVersionOptions,
  getGraphOverviewQueryKey,
  getWorldQueryKey,
  listCalendarsQueryKey,
  listEntitiesQueryKey,
  listEntityTypesOptions,
  listEntityTypesQueryKey,
  listFieldDefinitionsOptions,
  listFieldDefinitionsQueryKey,
  meQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import type {
  EntityOut,
  EntityTypeOut,
  EntityVersionOut,
  FieldDefinitionOut,
} from '../../api/generated/types.gen'
import { errorDetail, isLoggedOut } from '../../api/errors'
import { defaultDraft, type FieldDraft } from '../fields/fieldValues'
import {
  catchUp,
  draftFrom,
  draftToCreate,
  draftToUpdate,
  EMPTY_DRAFT,
  findProblem,
  isSameDraft,
  startFromVersion,
  tagChanges,
  type DraftProblem,
  type EntityDraft,
} from './draft'
import { renewLinkedEntities } from './useLinkedEntities'

const NO_TYPES = 'Could not load entity types — try reloading.'
const NO_FIELDS = 'Could not load the fields of this type — try reloading.'
const LOGGED_OUT = "You're logged out. Log in in another tab, then save again."

/** What the draft is of, as the page's address says. */
interface Place {
  worldId: string
  entityId: string | undefined
  version: string | null
}

interface State {
  /** Stays the same until the draft starts over. A save checks it, so that its
   * answer can't end up in another entity's draft. */
  id: number
  place: Place
  /** Whether everything it starts with has been loaded. */
  filled: boolean
  draft: EntityDraft
  /** The draft without anything unsaved: as filled in, or last saved. */
  clean: EntityDraft
  /** What the server last said the entity is. None yet for a new one. */
  saved: EntityOut | undefined
  /** The old version the draft starts from, until that's restored. */
  version: EntityVersionOut | undefined
  /** A new entity gets the defaults of its type, as soon as those are known. */
  needsDefaults: boolean
  /** What a running save has sent. */
  sent: EntityDraft | null
  problem: DraftProblem | null
  error: string | null
}

let lastId = 0

const blank = (place: Place): State => ({
  id: ++lastId,
  place,
  filled: false,
  draft: EMPTY_DRAFT,
  clean: EMPTY_DRAFT,
  saved: undefined,
  version: undefined,
  needsDefaults: false,
  sent: null,
  problem: null,
  error: null,
})

const isSamePlace = (a: Place, b: Place) =>
  a.worldId === b.worldId && a.entityId === b.entityId && a.version === b.version

/** What a running save has sent may already be on the server, or never get
 * there. So until its answer is in, the draft is unsaved whatever it says. */
const isUnsaved = ({ draft, clean, sent }: State) => sent !== null || !isSameDraft(draft, clean)

/** Whether the draft goes on when the page moves to `place`. */
function goesOnAt(state: State, place: Place): boolean {
  const { place: from, filled } = state
  if (isSamePlace(from, place)) return true
  if (!filled || from.worldId !== place.worldId) return false
  if (from.entityId !== place.entityId) {
    // Only from `new` to the entity that was just made from this draft.
    if (from.entityId !== undefined || place.entityId !== state.saved?.id) return false
  }
  // Another version of the same entity. The warning before leaving doesn't ask
  // on the same page, so unsaved text has to stay. And once an old version is
  // restored, the entity says the same as the draft.
  return (
    from.version === place.version ||
    isUnsaved(state) ||
    (place.version === null && !state.version)
  )
}

/** The fields to start with after picking a type. */
function fieldsOf({ clean, saved }: State, typeId: string): FieldDraft {
  if (typeId === clean.typeId) return clean.fields
  return typeId === saved?.entity_type_id ? (saved.custom_fields as FieldDraft) : {}
}

/** fetch() throws a TypeError if there's no answer at all. */
export const reason = (error: unknown) =>
  isLoggedOut(error)
    ? LOGGED_OUT
    : errorDetail(
        error,
        error instanceof TypeError ? 'Could not reach the server — try again.' : undefined,
      )

/** Keeps what the server has just answered for the next page. */
async function keepInCache(queryClient: QueryClient, worldId: string, entity: EntityOut) {
  const queryKey = getEntityQueryKey({ path: { world_id: worldId, entity_id: entity.id } })
  // An answer from before that must not come in after it.
  await queryClient.cancelQueries({ queryKey })
  queryClient.setQueryData(queryKey, entity)
}

/** Starts fetching what a save changes elsewhere. Also what isn't on screen:
 * the world's home page would otherwise open on the old list. */
function refreshAround(queryClient: QueryClient, worldId: string, entityId: string) {
  const path = { world_id: worldId }
  for (const queryKey of [
    listEntitiesQueryKey({ path }),
    getEntityLinksQueryKey({ path: { ...path, entity_id: entityId } }),
    listEntityTypesQueryKey({ path }),
    getWorldQueryKey({ path }),
    getGraphOverviewQueryKey({ path }),
  ])
    void queryClient.invalidateQueries({ queryKey, refetchType: 'all' })
  renewLinkedEntities(queryClient, worldId)
}

/** The draft of an entity, or of a new one without `entityId`. Reads `?name=`
 * (for a new one) and `?version=` from the address.
 *
 * It's filled in once. After that only typing changes it, and a save where the
 * server has something else and nothing was typed since. */
export function useEntityDraft(
  worldId: string,
  entityId: string | undefined,
): {
  /** Another one as soon as the draft starts over, but not for a first save. */
  id: number
  status: 'loading' | 'ready' | 'failed'
  draft: EntityDraft
  change: (patch: Partial<EntityDraft>) => void
  dirty: boolean
  saving: boolean
  saved: EntityOut | undefined
  version: EntityVersionOut | undefined
  types: EntityTypeOut[]
  definitions: FieldDefinitionOut[]
  problem: DraftProblem | null
  error: string | null
  /** null: a problem, an error, or a save already running */
  save: () => Promise<EntityOut | null>
  /** Makes the public address fit the saved name. Not during a save. While that
   * is running, another call only waits for it, and gives false. */
  updateAddress: () => Promise<boolean>
} {
  const queryClient = useQueryClient()
  const [params] = useSearchParams()
  const versionNumber = entityId === undefined ? null : params.get('version')

  const [state, setState] = useState(() => blank({ worldId, entityId, version: versionNumber }))
  // Typing and saving can follow each other before React renders again, and a
  // save goes on after several more renders. So the newest state is kept here.
  const latest = useRef(state)
  const update = useCallback((next: (state: State) => State) => {
    latest.current = next(latest.current)
    setState(latest.current)
  }, [])

  const here = goesOnAt(state, { worldId, entityId, version: versionNumber })
  const ready = state.filled && here
  const { draft, saved } = here ? state : { draft: EMPTY_DRAFT, saved: undefined }

  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId } }))
  const entity = useQuery({
    ...getEntityOptions({ path: { world_id: worldId, entity_id: entityId ?? '' } }),
    enabled: entityId !== undefined,
    refetchOnMount: 'always',
  })
  const version = useQuery({
    ...getEntityVersionOptions({
      path: { world_id: worldId, entity_id: entityId ?? '', number: Number(versionNumber) },
    }),
    enabled: versionNumber !== null,
    refetchOnMount: 'always',
  })
  const definitions = useQuery({
    ...listFieldDefinitionsOptions({ path: { world_id: worldId, type_id: draft.typeId } }),
    enabled: draft.typeId !== '',
  })

  // A save that someone didn't wait for goes on without its page. If they come
  // back meanwhile, the server may still say what it said before.
  const isBeingSaved = useIsMutating({ mutationKey: ['saveDraft', worldId, entityId] }) > 0
  // The browser's copy can be hours old, and people would write on in a text
  // that has long been changed in another tab. So only a fresh one will do.
  const isFresh = entity.isFetchedAfterMount && !entity.isFetching && !isBeingSaved
  // Old versions change too: their dates, with the calendars.
  const isVersionFresh = version.isFetchedAfterMount && !version.isFetching

  const failure =
    entityId === undefined
      ? types.isLoadingError && NO_TYPES
      : isFresh && entity.isError
        ? errorDetail(entity.error, 'Could not load this entity — try reloading.')
        : versionNumber !== null &&
          isVersionFresh &&
          version.isError &&
          errorDetail(version.error, 'Could not load this version')

  useEffect(() => {
    const place = { worldId, entityId, version: versionNumber }
    update((state) => {
      if (isSamePlace(state.place, place)) return state
      return goesOnAt(state, place) ? { ...state, place } : blank(place)
    })
  }, [update, worldId, entityId, versionNumber])

  const name = params.get('name') ?? ''
  useEffect(() => {
    const fill = (start: Pick<State, 'draft'> & Partial<State>) =>
      update((state) =>
        state.filled ? state : { ...state, ...start, clean: start.draft, filled: true },
      )
    if (failure) return
    if (entityId === undefined) {
      if (types.data)
        fill({
          draft: { ...EMPTY_DRAFT, typeId: types.data[0]?.id ?? '', name },
          needsDefaults: true,
        })
    } else if (isFresh && entity.data) {
      if (versionNumber === null) fill({ draft: draftFrom(entity.data), saved: entity.data })
      else if (isVersionFresh && version.data)
        fill({
          draft: draftFrom(startFromVersion(entity.data, version.data)),
          saved: entity.data,
          version: version.data,
        })
    }
  }, [
    update, state.filled, failure, worldId, entityId, versionNumber, name,
    types.data, isFresh, entity.data, isVersionFresh, version.data,
  ])

  const currentDefinitions = definitions.isFetching ? undefined : definitions.data
  useEffect(() => {
    if (!currentDefinitions) return
    update((state) => {
      if (!state.needsDefaults || state.draft.typeId !== draft.typeId) return state
      const defaults = defaultDraft(currentDefinitions)
      return {
        ...state,
        needsDefaults: false,
        draft: { ...state.draft, fields: { ...defaults, ...state.draft.fields } },
        // If the entity was saved before they came, they aren't saved yet.
        clean:
          !state.saved && state.clean.typeId === state.draft.typeId
            ? { ...state.clean, fields: defaults }
            : state.clean,
      }
    })
  }, [update, state.needsDefaults, draft.typeId, currentDefinitions])

  const change = useCallback(
    (patch: Partial<EntityDraft>) =>
      update((state) => {
        const { typeId = state.draft.typeId } = patch
        const isNewType = typeId !== state.draft.typeId
        const changed = isNewType ? { fields: fieldsOf(state, typeId), ...patch } : patch
        return {
          ...state,
          draft: { ...state.draft, ...changed },
          needsDefaults: isNewType ? !state.saved : state.needsDefaults,
          problem: state.problem && state.problem.where in changed ? null : state.problem,
        }
      }),
    [update],
  )

  // As a mutation, so that it can be seen from elsewhere that one is running
  // (above). It isn't held back while the browser thinks it's offline: someone
  // who saves wants to know now whether it worked.
  const { mutateAsync: run } = useMutation({
    mutationKey: ['saveDraft', worldId, entityId ?? saved?.id],
    mutationFn: (work: () => Promise<EntityOut | null>) => work(),
    networkMode: 'always',
  })

  // A save waits for this one. Otherwise the older of the two answers could come
  // last, and bring back the old address.
  const addressUpdate = useRef<{ id: number; running: Promise<unknown> }>(undefined)
  const updateAddress = useCallback(async () => {
    const { id, place, saved } = latest.current
    if (!saved) return false
    if (addressUpdate.current?.id === id) {
      await addressUpdate.current.running
      return false
    }
    const running = run(async () => {
      const { data: entity } = await updateEntitySlug({
        path: { world_id: place.worldId, entity_id: saved.id },
        throwOnError: true,
      })
      await keepInCache(queryClient, place.worldId, entity)
      // Only this. The rest may have been changed in another tab, and the draft
      // doesn't start from that.
      const { slug, slug_outdated } = entity
      update((state) =>
        state.id === id && state.saved
          ? { ...state, saved: { ...state.saved, slug, slug_outdated } }
          : state,
      )
      refreshAround(queryClient, place.worldId, entity.id)
      return entity
    })
    const mine = { id, running }
    addressUpdate.current = mine
    try {
      await running
    } finally {
      if (addressUpdate.current === mine) addressUpdate.current = undefined
    }
    return true
  }, [queryClient, update, run])

  // Always the same function, like `change`: a key binding of the editor is made
  // once and keeps the first. So it reads all it needs when it runs.
  const save = useCallback(async (): Promise<EntityOut | null> => {
    const { id, place, filled, draft, clean, saved, version, sent } = latest.current
    if (!filled || sent) return null
    const { worldId } = place
    const definitionsKey = listFieldDefinitionsQueryKey({
      path: { world_id: worldId, type_id: draft.typeId },
    })
    const definitions = queryClient.getQueryState<FieldDefinitionOut[]>(definitionsKey)
    const refetchDefinitions = () =>
      void queryClient.refetchQueries({ queryKey: definitionsKey, exact: true })

    const problem = findProblem(draft, definitions?.data ?? [])
    update((state) => ({ ...state, problem, error: null, sent: problem ? null : draft }))
    if (problem) return null
    if (definitions?.status === 'error' && !definitions.data) refetchDefinitions()

    const updateDraft = (next: (state: State) => State) =>
      update((state) => (state.id === id ? next(state) : state))
    const finish = (error: string | null) =>
      updateDraft((state) => ({ ...state, sent: null, error }))
    /** What to say about a refusal. If nobody is logged in anymore, the rest of
     * the app should know: the next address leads to the login then. */
    const explain = (refusal: unknown) => {
      if (isLoggedOut(refusal)) void queryClient.invalidateQueries({ queryKey: meQueryKey() })
      return reason(refusal)
    }

    // Against what the draft started from, not against an answer of the server:
    // that may have tags of others, which would then count as removed here.
    const tags = tagChanges(clean.tags, draft.tags)
    const tagsChanged = tags.add.length > 0 || tags.remove.length > 0

    /** Takes over what the server has now. While the tags are still to be sent,
     * theirs stay as they are, also if sending them fails. */
    async function keep(entity: EntityOut, tagsFollow: boolean) {
      await keepInCache(queryClient, worldId, entity)
      updateDraft((state) => {
        const stored = draftFrom(entity)
        return {
          ...state,
          saved: entity,
          clean: tagsFollow ? { ...stored, tags: state.clean.tags } : stored,
          version: undefined,
          draft: catchUp(state.draft, draft, tagsFollow ? { ...stored, tags: draft.tags } : stored),
        }
      })
    }

    async function send(): Promise<EntityOut | null> {
      await addressUpdate.current?.running.catch(() => {})
      // Someone may have deleted a field since it was typed into. The server
      // would refuse the whole entity for that.
      const known = definitions?.fetchStatus === 'idle' ? definitions.data : undefined
      const fields = Object.fromEntries(
        Object.entries(draft.fields).filter(
          ([id]) => !known || known.some((def) => def.id === id),
        ),
      )
      const body = { ...draft, fields }
      const { data: entity } = saved
        ? await updateEntity({
            path: { world_id: worldId, entity_id: saved.id },
            body: draftToUpdate(body, saved, version !== undefined),
            throwOnError: true,
          })
        : await createEntity({
            path: { world_id: worldId },
            body: draftToCreate(body),
            throwOnError: true,
          })

      await keep(entity, tagsChanged)
      let result: EntityOut | null = entity
      let error: string | null = null
      if (tagsChanged) {
        try {
          const { data: allTags } = await changeEntityTags({
            path: { world_id: worldId, entity_id: entity.id },
            body: tags,
            throwOnError: true,
          })
          result = { ...entity, tags: allTags }
          await keep(result, false)
        } catch (refusal) {
          result = null
          error = `Saved, but not the tags: ${explain(refusal)}`
        }
      }
      finish(error)
      // Last, and without waiting for it: what the page itself asks for after
      // this is newer, and replaces it.
      refreshAround(queryClient, worldId, entity.id)
      return result
    }

    try {
      return await run(send)
    } catch (error) {
      finish(explain(error))
      // It may have been refused because the fields are others by now, or the
      // calendar.
      refetchDefinitions()
      void queryClient.refetchQueries({
        queryKey: listCalendarsQueryKey({ path: { world_id: worldId } }),
        exact: true,
      })
      return null
    }
  }, [queryClient, update, run])

  return {
    id: here ? state.id : 0, // between the two
    status: ready ? 'ready' : failure ? 'failed' : 'loading',
    draft,
    change,
    // Also after a failed save: an old version that couldn't be restored looks
    // untouched, and someone who is just leaving wouldn't hear that it failed.
    dirty: ready && (isUnsaved(state) || state.error !== null),
    saving: ready && state.sent !== null,
    saved,
    version: ready ? state.version : undefined,
    types: types.data ?? [],
    definitions: definitions.data ?? [],
    problem: ready ? state.problem : null,
    error: ready
      ? (state.error ??
        (types.isLoadingError ? NO_TYPES : definitions.isLoadingError ? NO_FIELDS : null))
      : failure || null,
    save,
    updateAddress,
  }
}
