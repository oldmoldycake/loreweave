import { describe, expect, it } from 'vitest'
import { safeNext } from './nextParam'

describe('safeNext', () => {
  it('passes relative paths', () => {
    expect(safeNext('/join/tok-1')).toBe('/join/tok-1')
  })
  it('rejects absolute, protocol-relative and missing values', () => {
    expect(safeNext('https://evil.example')).toBe('/')
    expect(safeNext('//evil.example')).toBe('/')
    expect(safeNext(null)).toBe('/')
    expect(safeNext('join/no-slash')).toBe('/')
  })
  it('rejects backslash variants browsers normalize into protocol-relative URLs', () => {
    // Browsers treat '\' as '/' for special schemes, so '/\evil.example'
    // resolves to '//evil.example' — same open-redirect risk as '//host'.
    expect(safeNext('/\\evil.example')).toBe('/')
    expect(safeNext('/\\/evil.example')).toBe('/')
  })
})
