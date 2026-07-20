import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { IconMapPin } from '@tabler/icons-react'
import { listEntityMapPinsOptions } from '../../api/generated/@tanstack/react-query.gen'
import { SectionRule } from '../../components/ui'

export function OnMapsSection({ worldId, entityId }: { worldId: string; entityId: string }) {
  const pins = useQuery(
    listEntityMapPinsOptions({ path: { world_id: worldId, entity_id: entityId } }),
  )
  if (!pins.data || pins.data.length === 0) return null
  return (
    <section data-slot="maps">
      <SectionRule>On maps</SectionRule>
      <ul className="mt-2 space-y-1">
        {pins.data.map((pin) => (
          <li key={pin.id}>
            <Link
              className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-2 hover:underline"
              to={`/worlds/${worldId}/maps/${pin.map.id}?pin=${pin.id}`}
            >
              <IconMapPin size={16} aria-hidden />
              {pin.map.name}
              {pin.label ? <span className="text-ink-muted">— {pin.label}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
