import { useEffect, useRef, useState } from 'react'

/** Poll a processing map image, but give up after ~3 minutes: a worker that
 * died after a successful enqueue leaves image_status='pending' forever, and
 * an abandoned tab would otherwise poll at 30 req/min indefinitely — on the
 * public surface that drains the shared rate-limit bucket. */
export const MAP_POLL_MS = 2000
export const MAP_POLL_MAX_ATTEMPTS = 90

/**
 * Pure boundary check — the body of the `refetchInterval` callback at all
 * four map-polling call sites (private/public × viewer/list), so the cap
 * and interval stay identical everywhere. `attempts` is the query's own
 * `state.dataUpdateCount` (the number of fetches it has ever completed),
 * which keeps counting whether or not this particular component instance
 * is still mounted to see it.
 */
export function mapPollInterval(isPending: boolean, attempts: number): number | false {
  return isPending && attempts < MAP_POLL_MAX_ATTEMPTS ? MAP_POLL_MS : false
}

/**
 * Render-time twin of `mapPollInterval`'s cap: true once a still-pending
 * query has completed `MAP_POLL_MAX_ATTEMPTS` fetches, so a page can swap
 * "processing" copy for a give-up message with a manual reload path instead
 * of quietly polling (or looking like it's polling) forever.
 *
 * Pass the query result's own `dataUpdatedAt` (bumped on every completed
 * fetch, including polls) and whether the freshest data is still pending.
 * Resets to 0 the moment `isPending` goes false, so a later replace-image
 * that goes pending again gets its own fresh budget.
 */
export function useMapPollGaveUp(dataUpdatedAt: number, isPending: boolean): boolean {
  const [attempts, setAttempts] = useState(0)
  const seenRef = useRef(dataUpdatedAt)

  useEffect(() => {
    if (dataUpdatedAt === seenRef.current) return
    seenRef.current = dataUpdatedAt
    setAttempts((prev) => (isPending ? prev + 1 : 0))
  }, [dataUpdatedAt, isPending])

  return isPending && attempts >= MAP_POLL_MAX_ATTEMPTS
}
