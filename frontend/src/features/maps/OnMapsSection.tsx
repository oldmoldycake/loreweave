import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { IconMapPin, IconPolygon } from '@tabler/icons-react'
import type { EntityMapFeatureOut } from '../../api/generated/types.gen'
import { useActiveCalendar } from '../calendars/useCalendars'
import { fmtRange } from '../dates/dates'
import { listEntityMapFeaturesOptions } from '../../api/generated/@tanstack/react-query.gen'
import { SectionRule } from '../../components/ui'
import type { IconComponent } from '../../components/ui'


/** Where this entity appears on the world's maps. Regions get their own
 * Territory heading: a nation's borders belong on the nation's page, which is
 * the whole point of features being entities rather than decorations. */
export function OnMapsSection({ worldId, entityId }: { worldId: string; entityId: string }) {
  const features = useQuery(
    listEntityMapFeaturesOptions({ path: { world_id: worldId, entity_id: entityId } }),
  )
  const { calendar } = useActiveCalendar(worldId)
  const rows = features.data ?? []
  if (rows.length === 0) return null
  const territory = rows.filter((r) => r.kind === 'region')
  const elsewhere = rows.filter((r) => r.kind !== 'region')

  const list = (title: string, items: EntityMapFeatureOut[], Icon: IconComponent) => (
    <>
      <SectionRule>{title}</SectionRule>
      <ul aria-label={title} className="mt-2 space-y-1">
        {items.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-x-2">
            <Link
              className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-2 hover:underline"
              to={`/worlds/${worldId}/maps/${row.map.id}?feature=${row.id}`}
            >
              <Icon size={16} aria-hidden />
              {row.map.name}
              {row.label ? <span className="text-ink-muted">— {row.label}</span> : null}
            </Link>
            <span className="text-xs text-ink-muted">{fmtRange(row, calendar)}</span>
          </li>
        ))}
      </ul>
    </>
  )

  return (
    <section data-slot="maps" className="space-y-4">
      {territory.length > 0 && list('Territory', territory, IconPolygon)}
      {elsewhere.length > 0 && list('On maps', elsewhere, IconMapPin)}
    </section>
  )
}
