import { describe, expect, it } from 'vitest'
import { PASSWORD_HINT, emailError, passwordError, requiredError } from './validation'

describe('requiredError', () => {
  it('flags blank and whitespace-only values', () => {
    expect(requiredError('Display name', '')).toBe('Display name is required.')
    expect(requiredError('Display name', '   ')).toBe('Display name is required.')
  })
  it('passes non-blank values', () => {
    expect(requiredError('Display name', 'Bea')).toBeNull()
  })
})

describe('emailError', () => {
  it('reports the required message first when blank', () => {
    expect(emailError('Email', '')).toBe('Email is required.')
  })
  it('reports a shape error for malformed addresses', () => {
    expect(emailError('Email', 'not-an-email')).toBe('Enter a valid email address.')
  })
  it('passes well-formed addresses', () => {
    expect(emailError('Email', 'bea@example.com')).toBeNull()
  })
})

describe('passwordError', () => {
  it('reports required when blank', () => {
    expect(passwordError('')).toBe('Password is required.')
  })
  it('reports the too-short message byte-identical to the static hint', () => {
    expect(passwordError('123')).toBe(PASSWORD_HINT)
    expect(passwordError('123')).toBe('At least 8 characters.')
  })
  it('passes passwords at least 8 characters long', () => {
    expect(passwordError('correct horse battery')).toBeNull()
    expect(passwordError('12345678')).toBeNull()
  })
})
