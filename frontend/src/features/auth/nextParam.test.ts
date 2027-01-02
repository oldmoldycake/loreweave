import { afterEach, describe, expect, it } from 'vitest'
import { keepInvitation } from '../invitations/keptInvitation'
import { invitationIn, safeNext } from './nextParam'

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

describe('invitationIn', () => {
  afterEach(() => sessionStorage.clear())

  it('finds the token that the join page kept, and only for that page', () => {
    expect(invitationIn('/join')).toBeNull()
    keepInvitation('tok-1_x')
    expect(invitationIn('/join')).toBe('tok-1_x')
    expect(invitationIn('/')).toBeNull()
  })

  it('finds the token of a join link, and nothing else', () => {
    expect(invitationIn('/join#tok-1_x')).toBe('tok-1_x')
    expect(invitationIn('/join/tok-1_x')).toBe('tok-1_x')
    for (const next of ['/', '/join/', '/join#', '/join/a/b', '/worlds/join/a']) {
      expect(invitationIn(next)).toBeNull()
    }
  })
})
