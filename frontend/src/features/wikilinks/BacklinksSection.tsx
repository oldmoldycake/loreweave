import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { getEntityBacklinksOptions } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { ErrorText, SectionRule } from '../../components/ui'

export default function BacklinksSection({
  worldId,
  entityId,
}: {
  worldId: string
  entityId: string
}) {
  const backlinks = useQuery(
    getEntityBacklinksOptions({ path: { world_id: worldId, entity_id: entityId } }),
  )
  if (backlinks.isError) {
    return <ErrorText>{errorDetail(backlinks.error, 'Could not load backlinks')}</ErrorText>
  }
  if (!backlinks.data || backlinks.data.length === 0) return null
  return (
    <section data-slot="backlinks">
      <SectionRule>Referenced by</SectionRule>
      <ul className="mt-2 flex flex-wrap gap-2">
        {backlinks.data.map((e) => (
          <li key={e.id}>
            <Link
              to={`/worlds/${worldId}/entities/${e.id}`}
              className="rounded-full border border-hairline px-2 py-0.5 text-sm text-primary hover:border-primary/50"
            >
              {e.name}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
