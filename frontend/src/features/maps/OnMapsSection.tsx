import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { IconMapPin } from '@tabler/icons-react'
import { listEntityMapFeaturesOptions } from '../../api/generated/@tanstack/react-query.gen'
import { SectionRule } from '../../components/ui'

export function OnMapsSection({ worldId, entityId }: { worldId: string; entityId: string }) {
  const features = useQuery(
    listEntityMapFeaturesOptions({ path: { world_id: worldId, entity_id: entityId } }),
  )
  if (!features.data || features.data.length === 0) return null
  return (
    <section data-slot="maps">
      <SectionRule>On maps</SectionRule>
      <ul className="mt-2 space-y-1">
        {features.data.map((feature) => (
          <li key={feature.id}>
            <Link
              className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-2 hover:underline"
              to={`/worlds/${worldId}/maps/${feature.map.id}?feature=${feature.id}`}
            >
              <IconMapPin size={16} aria-hidden />
              {feature.map.name}
              {feature.label ? <span className="text-ink-muted">— {feature.label}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
