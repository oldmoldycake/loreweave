import { describe, expect, it } from 'vitest'
import { MAP_POLL_MAX_ATTEMPTS, MAP_POLL_MS, mapPollInterval } from './mapPolling'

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
