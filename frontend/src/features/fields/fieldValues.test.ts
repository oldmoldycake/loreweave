import { describe, expect, it } from 'vitest'
import type { FieldDefinitionOut } from '../../api/generated/types.gen'
import { defaultDraft, draftFromEntity, draftToPatch, draftToPayload } from './fieldValues'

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
