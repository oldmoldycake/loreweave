import NotFoundPage from '../../components/NotFoundPage'
import { usePublicWorld } from './publicWorld'

/** Rendered inside PublicLayout for a typo'd sub-path under a *known,
 * published* world (e.g. /p/aria/bogus-tab) — usePublicWorld() is safe here.
 * Points the CTA back at this world's public page instead of the private
 * "/" dead end, since an anonymous visitor has nowhere else to go. */
export default function PublicNotFound() {
  const world = usePublicWorld()
  return <NotFoundPage inset action={{ label: `Back to ${world.name}`, to: `/p/${world.slug}` }} />
}
