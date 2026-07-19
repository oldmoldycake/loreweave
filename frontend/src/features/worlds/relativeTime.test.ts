import { describe, expect, it } from 'vitest'
import { formatRelativeTime } from './relativeTime'

const NOW = new Date('2026-07-18T12:00:00Z')

describe('formatRelativeTime', () => {
  it('formats a null/undefined timestamp as null', () => {
    expect(formatRelativeTime(null, NOW)).toBeNull()
    expect(formatRelativeTime(undefined, NOW)).toBeNull()
  })

  it('formats seconds and hours in the past', () => {
    expect(formatRelativeTime('2026-07-18T11:59:30Z', NOW)).toBe('30 seconds ago')
    expect(formatRelativeTime('2026-07-18T10:00:00Z', NOW)).toBe('2 hours ago')
  })

  it('uses calendar words for exact day boundaries', () => {
    expect(formatRelativeTime('2026-07-17T12:00:00Z', NOW)).toBe('yesterday')
  })

  it('formats months and years for older edits', () => {
    expect(formatRelativeTime('2026-05-18T12:00:00Z', NOW)).toBe('2 months ago')
    expect(formatRelativeTime('2024-07-18T12:00:00Z', NOW)).toBe('2 years ago')
  })
})
