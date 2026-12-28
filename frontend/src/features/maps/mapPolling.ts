import { useEffect, useRef, useState, type RefObject } from 'react'

/** Poll a processing map image, but give up after ~3 minutes: with the worker
 * down image_status stays 'pending' until it's back (it picks up lost images
 * itself then, see rescue_stuck_images in backend/app/worker.py), and an
 * abandoned tab would otherwise poll at 30 req/min all that time — on the
 * public surface that drains the shared rate-limit bucket. */
export const MAP_POLL_MS = 2000
export const MAP_POLL_MAX_ATTEMPTS = 90

/**
 * Pure boundary check — the body of the `refetchInterval` callback at all
 * four map-polling call sites (private/public × viewer/list), so the cap
 * and interval stay identical everywhere. `attempts` must be the SAME
 * `attemptsRef.current` passed to `useMapPollGaveUp` at that call site (NOT
 * the query's raw `state.dataUpdateCount` — that counter is monotonic for
 * the whole cache entry's lifetime and never resets across a pending →
 * ready → pending recovery, which would strand a later polling episode
 * against the previous one's already-exhausted count).
 */
export function mapPollInterval(isPending: boolean, attempts: number): number | false {
  return isPending && attempts < MAP_POLL_MAX_ATTEMPTS ? MAP_POLL_MS : false
}

/**
 * Owns the increment/reset logic for the ONE attempt tally shared with the
 * call site's `refetchInterval` callback, so the poll cap and the give-up
 * copy can never disagree about which episode they're counting.
 *
 * The call site creates `attemptsRef` itself — a plain `useRef(0)`, declared
 * BEFORE its `useQuery` call. (`refetchInterval` is invoked synchronously
 * while `useQuery` constructs its observer on first render, so the ref must
 * already exist by then; this hook can't create it because it needs to be
 * called after `useQuery` to receive that query's own `dataUpdatedAt`.) This
 * hook is the only thing that ever writes `attemptsRef.current`; the call
 * site's `refetchInterval` only reads it, re-read fresh on every render.
 *
 * Resets to 0 the moment `isPending` goes false, so a later replace-image
 * (or a new map entering the list query) that goes pending again gets its
 * own fresh budget — for the give-up copy AND for whether `refetchInterval`
 * is willing to schedule another poll at all.
 *
 * Pass the query result's own `dataUpdatedAt` (bumped on every completed
 * fetch, including polls, regardless of what triggered it — a poll, a
 * window-focus refetch, an invalidation, or a remount) and whether the
 * freshest data is still pending.
 */
export function useMapPollGaveUp(
  attemptsRef: RefObject<number>,
  dataUpdatedAt: number,
  isPending: boolean,
): boolean {
  const seenRef = useRef(dataUpdatedAt)
  const [pollGaveUp, setPollGaveUp] = useState(false)

  useEffect(() => {
    if (dataUpdatedAt === seenRef.current) return
    seenRef.current = dataUpdatedAt
    attemptsRef.current = isPending ? attemptsRef.current + 1 : 0
    setPollGaveUp(isPending && attemptsRef.current >= MAP_POLL_MAX_ATTEMPTS)
  }, [attemptsRef, dataUpdatedAt, isPending])

  return isPending && pollGaveUp
}
