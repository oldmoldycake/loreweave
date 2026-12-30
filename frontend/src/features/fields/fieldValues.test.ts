import { describe, expect, it } from 'vitest'
import type { FieldDefinitionOut } from '../../api/generated/types.gen'
import {
  defaultDraft,
  draftFromEntity,
  draftToPatch,
  draftToPayload,
  numberFieldsAreValid,
} from './fieldValues'

const DEF = (id: string, extra: Partial<FieldDefinitionOut> = {}): FieldDefinitionOut => ({
  id, entity_type_id: 't-person', key: id, label: id, field_type: 'text',
  config: {}, required: false, sort_order: 0,
  created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
  ...extra,
})

describe('defaultDraft', () => {
  it('pre-fills config defaults only', () => {
    const defs = [
      DEF('f-a', { config: { default: 'Mr.' } }),
      DEF('f-b'),
      DEF('f-c', { field_type: 'number', config: { default: 30 } }),
    ]
    expect(defaultDraft(defs)).toEqual({ 'f-a': 'Mr.', 'f-c': 30 })
  })
})

describe('draftFromEntity', () => {
  it('takes stored values for known definitions and ignores orphans', () => {
    const defs = [DEF('f-a'), DEF('f-b')]
    expect(draftFromEntity(defs, { 'f-a': 'x', 'f-orphan': 'y' })).toEqual({ 'f-a': 'x' })
  })
})

describe('draftToPayload (create)', () => {
  it('drops empty strings, nulls and empty lists', () => {
    expect(
      draftToPayload({ a: 'x', b: '', c: null, d: [], e: 0, f: false }),
    ).toEqual({ a: 'x', e: 0, f: false })
  })
})

describe('draftToPatch (edit)', () => {
  it('nulls out keys the entity had that are now empty, drops never-set empties', () => {
    expect(
      draftToPatch({ a: '', b: 'kept', c: '' }, { a: 'was set', b: 'old' }),
    ).toEqual({ a: null, b: 'kept' })
  })
})

describe('numberFieldsAreValid', () => {
  const defs = [DEF('f-age', { field_type: 'number' }), DEF('f-name')]

  it('accepts finite numbers, blanks and unset number fields', () => {
    expect(numberFieldsAreValid(defs, { 'f-age': 33 })).toBe(true)
    expect(numberFieldsAreValid(defs, { 'f-age': '' })).toBe(true)
    // An old version is restored without the fields it didn't have.
    expect(numberFieldsAreValid(defs, { 'f-age': null })).toBe(true)
    expect(numberFieldsAreValid(defs, {})).toBe(true)
  })

  it('rejects non-finite drafts (1e400 parses to Infinity, which JSON-serializes to null)', () => {
    expect(numberFieldsAreValid(defs, { 'f-age': '1e400' })).toBe(false)
    expect(numberFieldsAreValid(defs, { 'f-age': Infinity })).toBe(false)
    expect(numberFieldsAreValid(defs, { 'f-age': Number.NaN })).toBe(false)
  })

  it('ignores non-number field types', () => {
    expect(numberFieldsAreValid(defs, { 'f-name': 'not a number' })).toBe(true)
  })
})
