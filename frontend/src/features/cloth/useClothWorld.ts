import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  getGraphOverviewOptions,
  getWorldOptions,
  listEntityTypesOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { clothWorld, type ClothWorld } from './weave'

// The most the server gives. The cloth of a larger world shows the entities
// with the most connections, and `count` still says how many there are.
const THREADS = 100

/** The request for them, so that others on the page can use the same answer. */
export const overviewOptions = (worldId: string) =>
  getGraphOverviewOptions({ path: { world_id: worldId }, query: { limit: THREADS } })

/** What a world's cloth is woven from. The object stays the same until
 * something in it changes. */
export function useClothWorld(worldId: string, focus?: string) {
  const path = { world_id: worldId }
  const overview = useQuery(overviewOptions(worldId))
  const types = useQuery(listEntityTypesOptions({ path }))
  const world = useQuery(getWorldOptions({ path }))

  // Without the overview there's still a cloth, only without threads, and
  // without the types the threads have no color of their own.
  const ready = !overview.isPending && !types.isPending
  const count = world.data?.entity_count
  const woven = useMemo(
    () =>
      ready && count !== undefined
        ? clothWorld(overview.data, types.data ?? [], count, focus)
        : undefined,
    [ready, overview.data, types.data, count, focus],
  )

  /** Asks the server again and gives the new world, or the one from before if
   * that fails. An entity that was only just made can already be the `focus`. */
  async function refresh(newFocus = focus): Promise<ClothWorld> {
    // refetch() drops an answer that is still on its way: it may be older than
    // what was just saved.
    const [o, t, w] = await Promise.all([
      overview.refetch(),
      types.refetch(),
      world.refetch(),
    ])
    if (o.isSuccess && t.isSuccess && w.isSuccess)
      return clothWorld(o.data, t.data, w.data.entity_count, newFocus)
    return woven ?? clothWorld(undefined, [], w.data?.entity_count ?? 0)
  }

  return { world: woven, refresh }
}
