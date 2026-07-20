import { describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
  MAP_POLL_MAX_ATTEMPTS,
  MAP_POLL_MS,
  mapPollInterval,
  useMapPollGaveUp,
} from './mapPolling'

describe('mapPollInterval', () => {
  it('never polls once the status is no longer pending, regardless of attempts', () => {
    expect(mapPollInterval(false, 0)).toBe(false)
    expect(mapPollInterval(false, MAP_POLL_MAX_ATTEMPTS - 1)).toBe(false)
  })

  it('keeps polling at MAP_POLL_MS while pending and under the cap', () => {
    expect(mapPollInterval(true, 0)).toBe(MAP_POLL_MS)
    expect(mapPollInterval(true, MAP_POLL_MAX_ATTEMPTS - 1)).toBe(MAP_POLL_MS)
  })

  it('gives up exactly at the attempt cap boundary', () => {
    expect(mapPollInterval(true, MAP_POLL_MAX_ATTEMPTS)).toBe(false)
    expect(mapPollInterval(true, MAP_POLL_MAX_ATTEMPTS + 1)).toBe(false)
  })
})

describe('useMapPollGaveUp', () => {
  // Regression for the drift where `mapPollInterval` read the query's raw
  // (monotonic, never-resets) `dataUpdateCount` while this hook kept its own
  // tally that reset on recovery: a worker recovery followed by a brand-new
  // pending episode left `attempts` already past the cap, so `refetchInterval`
  // silently refused to poll at all while `pollGaveUp` still read false —
  // a permanent "Processing…" that was neither polling nor admitting it had
  // stopped. Both signals must now come from the one ref this hook owns.
  it('gives a fresh attempt budget to a new pending episode after a recovery', () => {
    // Stands in for the call site's `useRef(0)` — stable across rerenders,
    // same as a real ref, without needing a React component to host it.
    const attemptsRef = { current: 0 }
    const { result, rerender } = renderHook(
      ({ dataUpdatedAt, isPending }: { dataUpdatedAt: number; isPending: boolean }) => ({
        pollGaveUp: useMapPollGaveUp(attemptsRef, dataUpdatedAt, isPending),
        attemptsRef,
      }),
      { initialProps: { dataUpdatedAt: 0, isPending: true } },
    )

    // Episode 1: drive it to the give-up boundary, exactly as a stalled
    // worker would over MAP_POLL_MAX_ATTEMPTS completed polls.
    for (let t = 1; t <= MAP_POLL_MAX_ATTEMPTS; t++) {
      rerender({ dataUpdatedAt: t, isPending: true })
    }
    expect(result.current.pollGaveUp).toBe(true)
    expect(result.current.attemptsRef.current).toBe(MAP_POLL_MAX_ATTEMPTS)
    // The pure boundary function agrees with the hook's own tally: no more polls.
    expect(mapPollInterval(true, result.current.attemptsRef.current)).toBe(false)

    // Recovery: a non-poll fetch (window focus, invalidation, remount) lands
    // the query back to ready — this must reset the shared tally to 0.
    rerender({ dataUpdatedAt: MAP_POLL_MAX_ATTEMPTS + 1, isPending: false })
    expect(result.current.pollGaveUp).toBe(false)
    expect(result.current.attemptsRef.current).toBe(0)

    // A brand-new pending episode starts (e.g. an image replace, or a new
    // map entering the list query). It must poll again — not be stranded by
    // the previous episode's already-exhausted count — and its own give-up
    // state must track only this new episode.
    rerender({ dataUpdatedAt: MAP_POLL_MAX_ATTEMPTS + 2, isPending: true })
    expect(result.current.pollGaveUp).toBe(false)
    expect(mapPollInterval(true, result.current.attemptsRef.current)).toBe(MAP_POLL_MS)
  })
})
