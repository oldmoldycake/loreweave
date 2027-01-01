import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { getEntityOptions } from '../../api/generated/@tanstack/react-query.gen'
import type { FieldDefinitionOut } from '../../api/generated/types.gen'
import { Card } from '../../components/ui'
import WikiLinkMarkdown from '../wikilinks/WikiLinkMarkdown'

export default function CustomFieldsDisplay({
  worldId,
  entityId,
  definitions,
  values,
}: {
  worldId: string
  entityId: string
  definitions: FieldDefinitionOut[]
  values: Record<string, unknown>
}) {
  const withValues = definitions.filter(
    (d) => values[d.id] !== undefined && values[d.id] !== null,
  )
  if (withValues.length === 0) return null
  return (
    <Card padding="sm">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {withValues.map((def) => (
          <div key={def.id}>
            <dt className="font-display text-xs font-semibold tracking-wide text-ink-faint uppercase">
              {def.label}
            </dt>
            <dd className="text-sm text-ink">
              <FieldValueView
                worldId={worldId}
                entityId={entityId}
                def={def}
                value={values[def.id]}
              />
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

export function FieldValueView({
  worldId,
  entityId,
  def,
  value,
}: {
  worldId: string
  entityId: string
  def: FieldDefinitionOut
  value: unknown
}) {
  if (def.field_type === 'boolean') return <>{value ? 'Yes' : 'No'}</>
  if (def.field_type === 'multi_select' && Array.isArray(value))
    return <>{value.join(', ')}</>
  if (def.field_type === 'reference')
    return <ReferenceLink worldId={worldId} entityId={String(value)} />
  if (def.field_type === 'markdown')
    return (
      <div className="prose prose-loom prose-sm">
        <WikiLinkMarkdown worldId={worldId} entityId={entityId}>
          {String(value)}
        </WikiLinkMarkdown>
      </div>
    )
  return <>{String(value)}</>
}

function ReferenceLink({ worldId, entityId }: { worldId: string; entityId: string }) {
  const entity = useQuery(
    getEntityOptions({ path: { world_id: worldId, entity_id: entityId } }),
  )
  if (entity.isError) return <span className="text-ink-faint italic">deleted entity</span>
  return (
    <Link
      to={`/worlds/${worldId}/entities/${entityId}`}
      className="text-primary hover:underline"
    >
      {entity.data?.name ?? '…'}
    </Link>
  )
}
