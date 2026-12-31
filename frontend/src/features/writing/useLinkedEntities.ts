import { useMemo, useState } from 'react'
import {
  useQueries,
  useQuery,
  type Query,
  type QueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { getEntity, searchWorld } from '../../api/generated/sdk.gen'
import type { GraphNode } from '../../api/generated/types.gen'
import { overviewOptions } from '../cloth/useClothWorld'
import { foldName } from '../wikilinks/wikilinkText'

export interface LinkedEntity {
  id: string
  name: string
  summary: string
  entity_type_id: string
  portrait_media_id: string | null
}

// The cards are an extra: saving must never have to wait for them.
const MOST = 40
const AT_ONCE = 3
const KEPT = 60_000 // ms

const KEY = 'linkedEntity'

/** The entities with these names, in the same order. What the cloth has loaded
 * answers for most of them; only the others are looked up on the server.
 *
 * An answer is good for a minute, but not on the next page that opens: people
 * go to an entity, change it, and come back. Until there's a new answer, the old
 * one is given. */
export function useLinkedEntities(worldId: string, names: string[]): LinkedEntity[] {
  // Loading it, and loading it again, is up to the cloth.
  const { data: overview, isPending } = useQuery({
    ...overviewOptions(worldId),
    refetchOnMount: false,
    retryOnMount: false,
  })
  const byName = useMemo(() => {
    const nodes = new Map<string, GraphNode[]>()
    for (const node of overview?.nodes ?? []) {
      const key = foldName(node.name)
      nodes.set(key, [...(nodes.get(key) ?? []), node])
    }
    return nodes
  }, [overview])
  const near = useMemo(
    () => new Map(names.map((name) => [name, choose(byName.get(foldName(name)) ?? [], name)])),
    [names, byName],
  )
  const unknown = useMemo(() => {
    if (isPending) return []
    // In a world with more than that, the exact name may be somewhere else.
    const isSure = (name: string) =>
      near.get(name) && (!overview?.truncated || near.get(name)!.name === name)
    // The server searches from two letters on, and has no longer names.
    const canBe = ({ length }: string) => length >= 2 && length <= 200
    return names.filter((name) => canBe(name) && !isSure(name)).slice(0, MOST)
  }, [names, near, overview, isPending])

  const [opened] = useState(Date.now)
  const answers = useQueries({
    queries: unknown.map((name) => ({
      queryKey: [KEY, worldId, name],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        inTurn(() => lookUp(worldId, name, signal)),
      staleTime: ({ state }: Query<LinkedEntity | null>) =>
        state.dataUpdatedAt < opened ? 0 : KEPT,
      retry: false,
    })),
    combine: dataOf,
  })

  return useMemo(() => {
    const found = new Map<string, LinkedEntity>()
    for (const name of names) {
      const entity = answers[unknown.indexOf(name)] ?? near.get(name)
      // Under its old name and its new one, for the minute after it got that.
      if (entity && !found.has(entity.id)) found.set(entity.id, entity)
    }
    return [...found.values()]
  }, [names, near, unknown, answers])
}

/** Looks up again what the page shows and last asked for more than a minute ago.
 * Meant for after a save: nothing else renews it while the page is open. */
export function renewLinkedEntities(queryClient: QueryClient, worldId: string) {
  void queryClient.refetchQueries(
    {
      queryKey: [KEY, worldId],
      type: 'active',
      predicate: ({ state }) =>
        Date.now() - Math.max(state.dataUpdatedAt, state.errorUpdatedAt) >= KEPT,
    },
    { cancelRefetch: false },
  )
}

const dataOf = (results: UseQueryResult<LinkedEntity | null>[]) => results.map(({ data }) => data)

/** The one that the server links this name to, as `resolve_name` does in
 * backend/app/services/wikilinks.py: written the same way, or the lowest slug. */
function choose<T extends { name: string; slug: string }>(all: T[], name: string): T | undefined {
  const inOrder = all.toSorted((a, b) => (a.slug < b.slug ? -1 : 1))
  return inOrder.find((entity) => entity.name === name) ?? inOrder[0]
}

/** null if there's no such entity. */
async function lookUp(
  worldId: string,
  name: string,
  signal: AbortSignal,
): Promise<LinkedEntity | null> {
  const { data: hits } = await searchWorld({
    path: { world_id: worldId },
    query: { q: name },
    signal,
    throwOnError: true,
  })
  const hit = choose(hits.filter((h) => foldName(h.name) === foldName(name)), name)
  if (!hit) return null
  const { data: entity } = await getEntity({
    path: { world_id: worldId, entity_id: hit.id },
    signal,
    throwOnError: true,
  })
  const { id, summary, entity_type_id, portrait_media_id = null } = entity
  return { id, name: entity.name, summary, entity_type_id, portrait_media_id }
}

let running = 0
const waiting: (() => void)[] = []

/** Does the work once fewer than AT_ONCE others are at it. */
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running < AT_ONCE) running++
  else await new Promise<void>((start) => waiting.push(start))
  try {
    return await work()
  } finally {
    // Whoever is next takes this place.
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}
