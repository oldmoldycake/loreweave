import { useQuery } from '@tanstack/react-query'
import { getWorldOptions } from '../../api/generated/@tanstack/react-query.gen'

export type WorldRole = 'owner' | 'editor' | 'viewer'

/** The caller's role in a world. Gating is conditional rendering ONLY —
 * the server enforces roles regardless (viewer-403 sweep, backend Task 6).
 * While loading, canEdit is false: affordances pop in, never error out. */
export function useWorldRole(worldId: string | undefined) {
  const world = useQuery({
    ...getWorldOptions({ path: { world_id: worldId! } }),
    enabled: !!worldId,
  })
  const role = world.data?.role as WorldRole | undefined
  return {
    role,
    canEdit: role === 'owner' || role === 'editor',
    isOwner: role === 'owner',
  }
}
