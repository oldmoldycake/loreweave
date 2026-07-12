import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { getEntityOptions } from '../../api/generated/@tanstack/react-query.gen'
import type { FieldDefinitionOut } from '../../api/generated/types.gen'

export default function CustomFieldsDisplay({
  worldId,
  definitions,
  values,
}: {
  worldId: string
  definitions: FieldDefinitionOut[]
  values: Record<string, unknown>
}) {
  const withValues = definitions.filter(
    (d) => values[d.id] !== undefined && values[d.id] !== null,
  )
  if (withValues.length === 0) return null
  return (
    <dl className="grid gap-x-6 gap-y-2 rounded border border-hairline p-4 sm:grid-cols-2">
      {withValues.map((def) => (
        <div key={def.id}>
          <dt className="font-display text-xs font-semibold tracking-wide text-ink-faint uppercase">
            {def.label}
          </dt>
          <dd className="text-sm text-ink">
            <FieldValueView worldId={worldId} def={def} value={values[def.id]} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

function FieldValueView({
  worldId,
  def,
  value,
}: {
  worldId: string
  def: FieldDefinitionOut
  value: unknown
}) {
  if (def.field_type === 'boolean') return <>{value ? 'Yes' : 'No'}</>
  if (def.field_type === 'multi_select' && Array.isArray(value))
    return <>{value.join(', ')}</>
  if (def.field_type === 'reference')
    return <ReferenceLink worldId={worldId} entityId={String(value)} />
  // markdown values render as plain text here (full rendering would nest
  // articles inside a <dd>); the body remains the long-form surface.
  return <>{String(value)}</>
}

function ReferenceLink({ worldId, entityId }: { worldId: string; entityId: string }) {
  const entity = useQuery(
    getEntityOptions({ path: { world_id: worldId, entity_id: entityId } }),
  )
  return (
    <Link
      to={`/worlds/${worldId}/entities/${entityId}`}
      className="text-primary hover:underline"
    >
      {entity.data?.name ?? '…'}
    </Link>
  )
}
