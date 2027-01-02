import { useEffect, useId, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import { IconCopy, IconEye, IconEyeOff, IconHistory, IconPencil, IconTopologyStar3, IconTrash } from '@tabler/icons-react'
import {
  deleteEntityMutation,
  duplicateEntityMutation,
  getEntityOptions,
  getEntityQueryKey,
  getWorldOptions,
  getWorldQueryKey,
  listEntitiesQueryKey,
  listEntityMediaOptions,
  listEntityTypesOptions,
  listFieldDefinitionsOptions,
  updateEntityMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import CustomFieldsDisplay from '../fields/CustomFieldsDisplay'
import { errorDetail, isNotFound } from '../../api/errors'
import {
  Badge,
  Button,
  Chip,
  ConfirmDialog,
  ErrorText,
  LinkButton,
  PageError,
  Selvage,
  SkeletonDetail,
  useToast,
} from '../../components/ui'
import TagPicker from './TagPicker'
import RelationshipsSection from '../relationships/RelationshipsSection'
import WikiLinkMarkdown from '../wikilinks/WikiLinkMarkdown'
import BacklinksSection from '../wikilinks/BacklinksSection'
import { useWorldRole } from '../worlds/useWorldRole'
import EntityMediaSection from '../media/EntityMediaSection'
import { mediaFileUrl, mediaThumbUrl } from '../media/urls'
import { OnMapsSection } from '../maps/OnMapsSection'
import { fmtConvertedStart, fmtRange } from '../dates/dates'
import { engineDefFrom } from '../calendars/engine'
import { useActiveCalendar } from '../calendars/useCalendars'

/** Each entity has a page of its own: what is being saved, was refused or is
 * open on one doesn't follow to the next. */
export default function EntityDetailPage() {
  const { entityId } = useParams()
  return <EntityPage key={entityId} />
}

function EntityPage() {
  const { worldId, entityId } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const path = { world_id: worldId!, entity_id: entityId! }
  const { canEdit } = useWorldRole(worldId)
  const { calendar, extras } = useActiveCalendar(worldId)
  // The same answer the role comes from, so it's there once canEdit is true.
  const world = useQuery(getWorldOptions({ path: { world_id: worldId! } })).data
  const toast = useToast()
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [gone, setGone] = useState(false)
  const visibilityErrorId = useId()
  // A change can be refused after someone has gone on to another page.
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

  const entity = useQuery(getEntityOptions({ path }))
  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  const media = useQuery(
    listEntityMediaOptions({ path: { world_id: worldId!, entity_id: entityId! } }),
  )
  const portrait = (media.data ?? []).find((m) => m.media_role === 'portrait')

  const remove = useMutation({
    ...deleteEntityMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: listEntitiesQueryKey({ path: { world_id: worldId! } }),
      })
      toast.success('Entity deleted')
      navigate(`/worlds/${worldId}/entities`)
    },
  })

  const definitions = useQuery({
    ...listFieldDefinitionsOptions({
      path: { world_id: worldId!, type_id: entity.data?.entity_type_id ?? '' },
    }),
    enabled: !!entity.data,
  })

  const duplicate = useMutation({
    ...duplicateEntityMutation(),
    onSuccess: async (copy) => {
      await queryClient.invalidateQueries({
        queryKey: listEntitiesQueryKey({ path: { world_id: worldId! } }),
      })
      toast.success('Entity duplicated')
      navigate(`/worlds/${worldId}/entities/${copy.id}`)
    },
    onError: (error) => {
      if (here.current) return
      toast.error(`Could not duplicate ${entity.data?.name}: ${errorDetail(error)}`)
    },
  })

  const toggleHiddenFromPublic = useMutation({
    ...updateEntityMutation(),
    onSuccess: async (updated) => {
      const queryKey = getEntityQueryKey({ path })
      // An answer from before the change must not come in after this one.
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData(queryKey, updated)
      // What such a fetch was for, tags for example, is asked again.
      void queryClient.invalidateQueries({ queryKey })
      // It counts its hidden entities, and may be on no page by now.
      void queryClient.invalidateQueries({
        queryKey: getWorldQueryKey({ path: { world_id: worldId! } }),
        refetchType: 'all',
      })
      const now = updated.hidden_from_public
        ? 'hidden from public'
        : world?.published
          ? 'visible to public'
          : 'visible once the world is published'
      toast.success(`${updated.name} ${now}`)
      await queryClient.invalidateQueries({
        queryKey: listEntitiesQueryKey({ path: { world_id: worldId! } }),
      })
    },
    onError: (error) => {
      if (here.current) return
      toast.error(`Could not update visibility of ${entity.data?.name}: ${errorDetail(error)}`)
    },
  })

  // Once gone, it stays so until a fetch works: the next one can fail for another
  // reason, and its error then takes the place of the "not found".
  if (isNotFound(entity.error) && !gone) setGone(true)
  if (entity.isSuccess && gone) setGone(false)

  if (entity.isPending) return <SkeletonDetail />
  if (gone) return <PageError message="Entity not found" />
  // Fetching again may fail: then what is there stays.
  if (entity.isLoadingError)
    return <PageError message={errorDetail(entity.error, 'Entity not found')} />

  const type = (types.data ?? []).find((t) => t.id === entity.data.entity_type_id)
  const hidden = entity.data.hidden_from_public
  const visibility = hidden
    ? 'Hidden from public'
    : world?.published
      ? 'Visible to public'
      : 'Visible once published'

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          {portrait && (
            <img
              src={
                portrait.thumb_status === 'ready'
                  ? mediaThumbUrl(worldId!, portrait.id)
                  : mediaFileUrl(worldId!, portrait.id)
              }
              alt={`${entity.data.name} portrait`}
              className="h-24 w-24 shrink-0 rounded border border-hairline object-cover"
            />
          )}
          <Selvage color={type?.color ?? 'var(--color-hairline)'}>
            <h1 className="font-display text-2xl font-semibold text-ink">{entity.data.name}</h1>
            <div className="mt-1 flex items-center gap-2">
              {type && <Badge color={type.color}>{type.name}</Badge>}
            </div>
            {fmtRange(entity.data, calendar) && (
              <p className="mt-1 font-mono text-xs text-ink-muted">
                {fmtRange(entity.data, calendar)}
              </p>
            )}
            {calendar &&
              extras.map((extra) => {
                const converted = fmtConvertedStart(
                  calendar, engineDefFrom(extra), entity.data,
                )
                return converted ? (
                  <p key={extra.id} className="mt-0.5 font-mono text-xs text-ink-faint">
                    {extra.name}: {converted}
                  </p>
                ) : null
              })}
          </Selvage>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/worlds/${worldId}/graph?root=${entityId}`}>
            <Button variant="ghost" icon={IconTopologyStar3}>View graph</Button>
          </Link>
          {canEdit && (
            <>
              <Button
                variant="ghost"
                icon={IconCopy}
                disabled={duplicate.isPending}
                onClick={() => duplicate.mutate({ path: { world_id: worldId!, entity_id: entityId! } })}
              >
                {duplicate.isPending ? 'Duplicating…' : 'Duplicate'}
              </Button>
              <LinkButton
                variant="ghost"
                icon={IconHistory}
                to={`/worlds/${worldId}/entities/${entityId}/history`}
              >
                History
              </LinkButton>
              <Link to={`/worlds/${worldId}/entities/${entityId}/edit`}>
                <Button variant="ghost" icon={IconPencil}>Edit</Button>
              </Link>
              <Button
                variant="danger"
                icon={IconTrash}
                disabled={remove.isPending}
                onClick={() => setConfirmingDelete(true)}
              >
                {remove.isPending ? 'Deleting…' : 'Delete'}
              </Button>
              <ConfirmDialog
                open={confirmingDelete}
                onOpenChange={(open) => {
                  setConfirmingDelete(open)
                  remove.reset()
                }}
                title={`Delete ${entity.data.name}?`}
                description="Its relationships, mentions, media links, history and its pins and shapes on maps will be removed. This cannot be undone."
                confirmLabel="Delete"
                danger
                busy={remove.isPending}
                onConfirm={() => remove.mutate({ path })}
              >
                <ErrorText>
                  {remove.isError ? errorDetail(remove.error, 'Could not delete this entity') : null}
                </ErrorText>
              </ConfirmDialog>
            </>
          )}
        </div>
      </div>
      {/* There before any error, so that a screen reader reads one out. */}
      <div role="alert">
        <ErrorText>
          {duplicate.isError
            ? errorDetail(duplicate.error, 'Could not duplicate this entity')
            : null}
        </ErrorText>
        <ErrorText id={visibilityErrorId}>
          {toggleHiddenFromPublic.isError
            ? errorDetail(toggleHiddenFromPublic.error, 'Could not update visibility')
            : null}
        </ErrorText>
      </div>

      <section data-slot="tags" className="flex flex-wrap items-center gap-2">
        {canEdit ? (
          <TagPicker
            worldId={worldId!}
            entityId={entityId!}
            currentTags={entity.data.tags ?? []}
          />
        ) : (
          <div className="flex flex-wrap gap-1">
            {(entity.data.tags ?? []).map((t) => (
              <Chip key={t.id}>#{t.name}</Chip>
            ))}
          </div>
        )}
        {canEdit && (
          // A button among chips: it says how things are and changes it. While
          // saving it's only aria-disabled, so that it keeps the focus. It takes
          // a chip's height in the row, so nothing below moves when it appears.
          <Button
            variant="secondary"
            size="sm"
            icon={hidden ? IconEyeOff : IconEye}
            className="-my-1 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-label={`${visibility}. ${hidden ? 'Stop hiding' : 'Hide from public'}`}
            aria-disabled={toggleHiddenFromPublic.isPending}
            aria-describedby={toggleHiddenFromPublic.isError ? visibilityErrorId : undefined}
            onClick={() => {
              if (toggleHiddenFromPublic.isPending) return
              toggleHiddenFromPublic.mutate({ path, body: { hidden_from_public: !hidden } })
            }}
          >
            {visibility}
          </Button>
        )}
      </section>

      {entity.data.summary && (
        <p className="font-prose text-lg text-ink-muted italic">{entity.data.summary}</p>
      )}

      <article className="prose prose-loom max-w-[70ch]">
        <WikiLinkMarkdown worldId={worldId!} entityId={entityId!}>
          {entity.data.body}
        </WikiLinkMarkdown>
      </article>

      <section data-slot="custom-fields">
        <CustomFieldsDisplay
          worldId={worldId!}
          entityId={entityId!}
          definitions={definitions.data ?? []}
          values={entity.data.custom_fields ?? {}}
        />
      </section>

      <section data-slot="relationships">
        <RelationshipsSection worldId={worldId!} entityId={entityId!} canEdit={canEdit} />
      </section>

      <OnMapsSection worldId={worldId!} entityId={entityId!} />

      <section data-slot="media">
        <EntityMediaSection worldId={worldId!} entityId={entityId!} canEdit={canEdit} />
      </section>

      <BacklinksSection worldId={worldId!} entityId={entityId!} />

      {entity.data.dev_notes && (
        <aside className="rounded border border-note/50 bg-note-wash p-4">
          <p className="mb-1 font-display text-xs font-semibold tracking-wide text-note-ink uppercase">
            Dev notes · private, non-canon
          </p>
          <p className="text-sm whitespace-pre-wrap text-ink">{entity.data.dev_notes}</p>
        </aside>
      )}
    </div>
  )
}
