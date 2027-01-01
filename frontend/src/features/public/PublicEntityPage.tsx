import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { publicGetEntityOptions } from '../../api/generated/@tanstack/react-query.gen'
import type { PublicRelationshipOut } from '../../api/generated/types.gen'
import NotFoundPage from '../../components/NotFoundPage'
import { Badge, Chip, chipLinkClass, SectionRule, SkeletonDetail } from '../../components/ui'
import { BACKLINKS_LIMIT } from '../wikilinks/backlinks'
import WikiLinkMarkdown from '../wikilinks/WikiLinkMarkdown'
import { foldName } from '../wikilinks/wikilinkText'
import { fmtRange } from '../dates/dates'
import { publicEngineDefFrom } from './publicCalendar'
import { usePublicHeadOverride } from './publicHead'
import { publicMediaFileUrl, publicMediaThumbUrl } from './urls'
import { usePublicWorld } from './publicWorld'

function fmtCustomFieldValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (Array.isArray(value)) return value.map(String).join(', ')
  if (value == null) return ''
  return String(value)
}

export default function PublicEntityPage() {
  const world = usePublicWorld()
  const { entitySlug } = useParams()
  const entity = useQuery(
    publicGetEntityOptions({ path: { world_slug: world.slug, entity_slug: entitySlug! } }),
  )

  const calendar = world.calendar ? publicEngineDefFrom(world.calendar) : null

  // Keyed by the same case/composition-folded name WikiLinkMarkdown's own
  // private-query matcher uses — the backend resolves case-insensitively
  // and reports each target's current canonical name, which can drift from
  // how a wikilink was actually typed in prose (e.g. `[[sam]]` vs. the
  // canonical `Sam`). Fold BOTH sides of the lookup or a case mismatch
  // silently falls through to plain text on the public page while the
  // private page still links it.
  const bySlug = useMemo(
    () => new Map((entity.data?.links ?? []).map((l) => [foldName(l.name), l.slug])),
    [entity.data],
  )
  const resolveLink = (name: string) => {
    const slug = bySlug.get(foldName(name))
    return slug ? `/p/${world.slug}/e/${slug}` : null
  }

  const relGroups = useMemo(() => {
    const map = new Map<string, PublicRelationshipOut[]>()
    for (const rel of entity.data?.relationships ?? []) {
      map.set(rel.label, [...(map.get(rel.label) ?? []), rel])
    }
    return [...map.entries()]
  }, [entity.data])

  // Reports this entity's title/description to PublicLayout, which is the
  // sole owner of the actual document.title/meta mutation (see
  // usePublicHeadOverride for why: a per-page effect racing PublicLayout's
  // own would have an ordering bug on a simultaneous mount). Falls back to
  // the world's description when the entity has none of its own.
  usePublicHeadOverride(
    entity.data
      ? {
          title: `${entity.data.name} · ${world.name} · Loreweave`,
          description: entity.data.summary || world.description,
        }
      : null,
  )

  if (entity.isPending) return <SkeletonDetail />
  if (entity.isError) return <NotFoundPage inset />

  const type = world.types.find((t) => t.id === entity.data.entity_type_id)
  const dateRange = fmtRange(entity.data, calendar)
  const customFields = entity.data.custom_fields.filter((f) => f.value != null)

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <div className="flex items-start gap-4">
        {entity.data.media
          .filter((m) => m.media_role === 'portrait')
          .slice(0, 1)
          .map((m) => (
            <img
              key={m.id}
              src={
                m.thumb_status === 'ready'
                  ? publicMediaThumbUrl(world.slug, m.id)
                  : publicMediaFileUrl(world.slug, m.id)
              }
              alt={`${entity.data.name} portrait`}
              className="h-24 w-24 shrink-0 rounded border border-hairline object-cover"
            />
          ))}
        <div>
          <h1 className="font-display text-2xl font-semibold text-ink">{entity.data.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {type && <Badge color={type.color}>{type.name}</Badge>}
            {entity.data.tags.map((t) => (
              <Chip key={t}>#{t}</Chip>
            ))}
          </div>
          {dateRange && <p className="mt-1 font-mono text-xs text-ink-muted">{dateRange}</p>}
        </div>
      </div>

      {entity.data.summary && (
        <p className="font-prose text-lg text-ink-muted italic">{entity.data.summary}</p>
      )}

      <article className="prose prose-loom">
        <WikiLinkMarkdown resolveLink={resolveLink}>{entity.data.body}</WikiLinkMarkdown>
      </article>

      {customFields.length > 0 && (
        <dl className="grid gap-x-6 gap-y-2 rounded border border-hairline p-4 sm:grid-cols-2">
          {customFields.map((f) => (
            <div key={f.label}>
              <dt className="font-display text-xs font-semibold tracking-wide text-ink-faint uppercase">
                {f.label}
              </dt>
              <dd className="text-sm text-ink">{fmtCustomFieldValue(f.value)}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="space-y-3">
        <SectionRule>Relationships</SectionRule>
        {entity.data.relationships_truncated && (
          <p className="rounded bg-note-wash px-2 py-1 text-xs text-note-ink">
            Showing the first {entity.data.relationships.length} relationships — this entity has
            more than can be displayed here.
          </p>
        )}
        {relGroups.length === 0 ? (
          <p className="text-sm text-ink-muted">No relationships to show.</p>
        ) : (
          relGroups.map(([label, items]) => (
            <div key={label}>
              <h3 className="mb-1 font-display text-sm font-medium text-ink-muted">{label}</h3>
              <ul className="space-y-1">
                {items.map((rel, i) => {
                  const range = fmtRange(rel, calendar)
                  return (
                    <li
                      key={`${rel.other.id}-${i}`}
                      className="flex flex-wrap items-center gap-2 rounded border border-hairline px-2 py-1 text-sm"
                    >
                      <Link
                        to={`/p/${world.slug}/e/${rel.other.slug}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {rel.other.name}
                      </Link>
                      {range && <span className="text-xs text-ink-faint">{range}</span>}
                      {rel.weight != null && (
                        <span className="text-xs text-ink-faint">weight {rel.weight}</span>
                      )}
                      {rel.note && (
                        <span className="text-xs text-ink-faint italic" title={rel.note}>
                          note
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))
        )}
      </div>

      <div className="space-y-3">
        <SectionRule>Media</SectionRule>
        {entity.data.media.length === 0 ? (
          <p className="text-sm text-ink-muted">No media to show.</p>
        ) : (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
            {entity.data.media.map((m) => (
              <a
                key={m.id}
                href={publicMediaFileUrl(world.slug, m.id)}
                target="_blank"
                rel="noreferrer"
                aria-label={`open ${entity.data.name} image full size`}
              >
                <img
                  src={
                    m.thumb_status === 'ready'
                      ? publicMediaThumbUrl(world.slug, m.id)
                      : publicMediaFileUrl(world.slug, m.id)
                  }
                  alt={`${entity.data.name} image`}
                  className="aspect-square w-full rounded object-cover"
                />
              </a>
            ))}
          </div>
        )}
      </div>

      {entity.data.backlinks.length > 0 && (
        <section data-slot="backlinks">
          <SectionRule>Referenced by</SectionRule>
          <ul className="mt-2 flex flex-wrap gap-2">
            {entity.data.backlinks.map((e) => (
              <li key={e.id}>
                <Link to={`/p/${world.slug}/e/${e.slug}`} className={chipLinkClass}>
                  {e.name}
                </Link>
              </li>
            ))}
          </ul>
          {entity.data.backlinks.length >= BACKLINKS_LIMIT && (
            <p className="mt-2 text-xs text-ink-muted">Showing the first {BACKLINKS_LIMIT}.</p>
          )}
        </section>
      )}
    </div>
  )
}
