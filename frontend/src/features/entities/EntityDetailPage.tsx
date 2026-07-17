import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import {
  deleteEntityMutation,
  duplicateEntityMutation,
  getEntityOptions,
  listEntitiesQueryKey,
  listEntityMediaOptions,
  listEntityTypesOptions,
  listFieldDefinitionsOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import CustomFieldsDisplay from '../fields/CustomFieldsDisplay'
import { errorDetail } from '../../api/errors'
import { Badge, Button, ErrorText, Selvage } from '../../components/ui'
import TagPicker from './TagPicker'
import RelationshipsSection from '../relationships/RelationshipsSection'
import WikiLinkMarkdown from '../wikilinks/WikiLinkMarkdown'
import BacklinksSection from '../wikilinks/BacklinksSection'
import { useWorldRole } from '../worlds/useWorldRole'
import EntityMediaSection from '../media/EntityMediaSection'
import { mediaFileUrl, mediaThumbUrl } from '../media/urls'
import { fmtConvertedStart, fmtRange } from '../dates/dates'
import { engineDefFrom } from '../calendars/engine'
import { useActiveCalendar } from '../calendars/useCalendars'

export default function EntityDetailPage() {
  const { worldId, entityId } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const path = { world_id: worldId!, entity_id: entityId! }
  const { canEdit } = useWorldRole(worldId)
  const { calendar, extras } = useActiveCalendar(worldId)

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
      navigate(`/worlds/${worldId}/entities/${copy.id}`)
    },
  })

  if (entity.isPending) return <p className="px-4 py-10 text-center text-sm text-ink-faint">Loading…</p>
  if (entity.isError)
    return (
      <div className="px-4 py-10 text-center">
        <ErrorText>{errorDetail(entity.error, 'Entity not found')}</ErrorText>
      </div>
    )

  const type = (types.data ?? []).find((t) => t.id === entity.data.entity_type_id)

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="flex items-start justify-between gap-4">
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
        <div className="flex shrink-0 gap-2">
          <Link to={`/worlds/${worldId}/graph?root=${entityId}`}>
            <Button variant="ghost">View graph</Button>
          </Link>
          {canEdit && (
            <>
              <Button
                variant="ghost"
                disabled={duplicate.isPending}
                onClick={() => duplicate.mutate({ path: { world_id: worldId!, entity_id: entityId! } })}
              >
                {duplicate.isPending ? 'Duplicating…' : 'Duplicate'}
              </Button>
              <Link to={`/worlds/${worldId}/entities/${entityId}/edit`}>
                <Button variant="ghost">Edit</Button>
              </Link>
              <Button
                variant="danger"
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(`Delete "${entity.data.name}"? This cannot be undone.`))
                    remove.mutate({ path })
                }}
              >
                {remove.isPending ? 'Deleting…' : 'Delete'}
              </Button>
            </>
          )}
        </div>
      </div>
      <ErrorText>
        {(remove.isError ? errorDetail(remove.error, 'Could not delete this entity') : null) ??
          (duplicate.isError
            ? errorDetail(duplicate.error, 'Could not duplicate this entity')
            : null)}
      </ErrorText>

      <section data-slot="tags">
        {canEdit ? (
          <TagPicker worldId={worldId!} entityId={entityId!} currentTags={entity.data.tags ?? []} />
        ) : (
          <div className="flex flex-wrap gap-1">
            {(entity.data.tags ?? []).map((t) => (
              <span
                key={t.id}
                className="rounded-full bg-ink/10 px-2 py-0.5 text-xs text-ink-muted"
              >
                #{t.name}
              </span>
            ))}
          </div>
        )}
      </section>

      <section data-slot="custom-fields">
        <CustomFieldsDisplay
          worldId={worldId!}
          definitions={definitions.data ?? []}
          values={entity.data.custom_fields ?? {}}
        />
      </section>

      <section data-slot="media">
        <EntityMediaSection worldId={worldId!} entityId={entityId!} canEdit={canEdit} />
      </section>

      <section data-slot="relationships">
        <RelationshipsSection worldId={worldId!} entityId={entityId!} canEdit={canEdit} />
      </section>

      {entity.data.summary && (
        <p className="font-prose text-lg text-ink-muted italic">{entity.data.summary}</p>
      )}

      <article className="prose prose-loom">
        <WikiLinkMarkdown worldId={worldId!} entityId={entityId!}>
          {entity.data.body}
        </WikiLinkMarkdown>
      </article>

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
