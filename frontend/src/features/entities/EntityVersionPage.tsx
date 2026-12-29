import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { IconRestore } from '@tabler/icons-react'
import {
  getEntityOptions,
  getEntityVersionOptions,
  listEntityTypesOptions,
  listEntityVersionsOptions,
  listFieldDefinitionsOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import type { EntityVersionContent, FieldDefinitionOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Badge, Card, LinkButton, PageError, SectionRule, SkeletonDetail } from '../../components/ui'
import { useActiveCalendar } from '../calendars/useCalendars'
import { fmtRange } from '../dates/dates'
import CustomFieldsDisplay, { FieldValueView } from '../fields/CustomFieldsDisplay'
import WikiLinkMarkdown from '../wikilinks/WikiLinkMarkdown'
import { TextDiff } from './TextDiff'
import { authorName, NOTHING_LEFT, savedAt } from './versions'

export default function EntityVersionPage() {
  const { worldId, entityId, number } = useParams()
  const path = { world_id: worldId!, entity_id: entityId! }
  const entityUrl = `/worlds/${worldId}/entities/${entityId}`

  const entity = useQuery(getEntityOptions({ path }))
  const version = useQuery({
    ...getEntityVersionOptions({ path: { ...path, number: Number(number) } }),
    // The one before stays on screen while going through them.
    placeholderData: (previous) => previous,
  })
  // They're numbered from 1 up, so the total is the number of the newest one.
  const versions = useQuery(listEntityVersionsOptions({ path, query: { limit: 1 } }))
  const types = useQuery(listEntityTypesOptions({ path: { world_id: worldId! } }))
  const { calendar } = useActiveCalendar(worldId)
  const definitions = useDefinitions(worldId!, version.data?.entity_type_id)
  const definitionsBefore = useDefinitions(worldId!, version.data?.previous?.entity_type_id)

  if (entity.isPending || version.isPending || types.isPending) return <SkeletonDetail />
  if (entity.isError || version.isError)
    return (
      <PageError
        message={errorDetail(entity.error ?? version.error, 'Could not load this version')}
        action={{ label: 'Back to entities', to: `/worlds/${worldId}/entities` }}
      />
    )

  const { previous, ...shown } = version.data
  const newest = versions.data?.total ?? shown.number
  const typeOf = (content: EntityVersionContent) =>
    types.data?.find((t) => t.id === content.entity_type_id)
  const typeName = (content: EntityVersionContent) => typeOf(content)?.name ?? 'Deleted type'

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <div>
        <Link to={`${entityUrl}/history`} className="text-sm text-primary hover:underline">
          ← History of {entity.data.name}
        </Link>
        <div className="mt-1 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div>
            <h1 className="flex items-center gap-2 font-display text-2xl font-semibold text-ink">
              Version {shown.number}
              {shown.number === newest && <Badge color="var(--color-primary)">Current</Badge>}
            </h1>
            <p className="mt-1 text-sm text-ink-muted">
              {authorName(shown.author)} · {savedAt(shown.created_at)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {shown.number > 1 && (
              <LinkButton variant="ghost" to={`${entityUrl}/history/${shown.number - 1}`}>
                Older
              </LinkButton>
            )}
            {shown.number < newest && (
              <>
                <LinkButton variant="ghost" to={`${entityUrl}/history/${shown.number + 1}`}>
                  Newer
                </LinkButton>
                <LinkButton
                  icon={IconRestore}
                  to={`${entityUrl}/edit?version=${shown.number}`}
                >
                  Restore
                </LinkButton>
              </>
            )}
          </div>
        </div>
      </div>

      {previous && (
        <section data-slot="changes" className="space-y-4">
          <SectionRule>What changed</SectionRule>
          <Changes
            worldId={worldId!}
            entityId={entityId!}
            before={previous}
            after={shown}
            typeName={typeName}
            dates={(content) => fmtRange(content, calendar)}
            definitions={[
              ...definitions,
              ...definitionsBefore.filter((d) => !definitions.some((other) => other.id === d.id)),
            ]}
          />
        </section>
      )}

      <section data-slot="version" className="space-y-4">
        <SectionRule>The whole version</SectionRule>
        <Card className="space-y-6">
          <div>
            <h2 className="font-display text-xl font-semibold text-ink">{shown.name}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Badge color={typeOf(shown)?.color ?? 'var(--color-hairline)'}>
                {typeName(shown)}
              </Badge>
              <span className="font-mono text-xs text-ink-muted">{fmtRange(shown, calendar)}</span>
            </div>
          </div>
          {shown.summary && (
            <p className="font-prose text-lg text-ink-muted italic">{shown.summary}</p>
          )}
          {shown.body && (
            <article className="prose prose-loom max-w-[70ch]">
              <WikiLinkMarkdown worldId={worldId!} entityId={entityId!}>
                {shown.body}
              </WikiLinkMarkdown>
            </article>
          )}
          <CustomFieldsDisplay
            worldId={worldId!}
            entityId={entityId!}
            definitions={definitions}
            values={shown.custom_fields}
          />
          {shown.dev_notes && (
            <aside className="rounded border border-note/50 bg-note-wash p-4">
              <p className="mb-1 font-display text-xs font-semibold tracking-wide text-note-ink uppercase">
                Dev notes · private, non-canon
              </p>
              <p className="text-sm whitespace-pre-wrap text-ink">{shown.dev_notes}</p>
            </aside>
          )}
        </Card>
      </section>
    </div>
  )
}

function useDefinitions(worldId: string, typeId: string | null | undefined): FieldDefinitionOut[] {
  const definitions = useQuery({
    ...listFieldDefinitionsOptions({ path: { world_id: worldId, type_id: typeId ?? '' } }),
    enabled: !!typeId,
  })
  return definitions.data ?? []
}

function Changes({
  worldId,
  entityId,
  before,
  after,
  typeName,
  dates,
  definitions,
}: {
  worldId: string
  entityId: string
  before: EntityVersionContent
  after: EntityVersionContent
  typeName: (content: EntityVersionContent) => string
  dates: (content: EntityVersionContent) => string
  definitions: FieldDefinitionOut[]
}) {
  const rows: { label: string; change: ReactNode }[] = []
  const addValue = (label: string, was: ReactNode, is: ReactNode) =>
    rows.push({ label, change: <ValueChange was={was} is={is} /> })
  const addText = (label: string, was: string, is: string) => {
    if (was !== is) rows.push({ label, change: <TextDiff before={was} after={is} /> })
  }

  if (before.entity_type_id !== after.entity_type_id)
    addValue('Type', typeName(before), typeName(after))
  if (before.name !== after.name) addValue('Name', before.name, after.name)
  addText('Summary', before.summary, after.summary)
  if (dates(before) !== dates(after)) addValue('Dates', dates(before), dates(after))
  for (const def of definitions) {
    const [was, is] = [before, after].map((content) => content.custom_fields[def.id] ?? null)
    if (JSON.stringify(was) === JSON.stringify(is)) continue
    if (def.field_type === 'text' || def.field_type === 'markdown') {
      addText(def.label, String(was ?? ''), String(is ?? ''))
      continue
    }
    const view = (value: unknown) =>
      value === null ? null : (
        <FieldValueView worldId={worldId} entityId={entityId} def={def} value={value} />
      )
    addValue(def.label, view(was), view(is))
  }
  addText('Body', before.body, after.body)
  addText('Dev notes', before.dev_notes, after.dev_notes)

  if (rows.length === 0) return <p className="text-sm text-ink-muted">{NOTHING_LEFT}.</p>
  return (
    <dl className="space-y-4">
      {rows.map(({ label, change }, i) => (
        <div key={i}>
          <dt className="mb-1 font-display text-xs font-semibold tracking-wide text-ink-faint uppercase">
            {label}
          </dt>
          <dd>{change}</dd>
        </div>
      ))}
    </dl>
  )
}

function ValueChange({ was, is }: { was: ReactNode; is: ReactNode }) {
  return (
    <p className="text-sm text-ink">
      {was ? <del className="text-ink-muted decoration-danger">{was}</del> : <Nothing />}
      <span aria-hidden className="mx-2 text-ink-faint">→</span>
      {is ? <ins className="no-underline">{is}</ins> : <Nothing />}
    </p>
  )
}

const Nothing = () => <span className="text-ink-faint italic">nothing</span>
