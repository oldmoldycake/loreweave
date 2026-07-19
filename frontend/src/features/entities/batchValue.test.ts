import { describe, expect, it } from 'vitest'
import type { FieldDefinitionOut } from '../../api/generated/types.gen'
import { batchValueIsValid, coerceBatchValue, hiddenFromPublicValue } from './batchValue'

const DEF = (field_type: FieldDefinitionOut['field_type']): FieldDefinitionOut => ({
  id: 'f-x', entity_type_id: 't-person', key: 'x', label: 'X', field_type,
  config: {}, required: false, sort_order: 0,
  created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
})

describe('coerceBatchValue', () => {
  it('types the raw bar input per field kind', () => {
    expect(coerceBatchValue(DEF('number'), ' 42 ', false)).toBe(42)
    expect(coerceBatchValue(DEF('boolean'), '', true)).toBe(true)
    expect(coerceBatchValue(DEF('boolean'), '', false)).toBe(false)
    expect(coerceBatchValue(DEF('multi_select'), 'a, b ,', false)).toEqual(['a', 'b'])
    expect(coerceBatchValue(DEF('text'), 'hello', false)).toBe('hello')
    expect(coerceBatchValue(DEF('date'), '2968-09-22', false)).toBe('2968-09-22')
  })
  it('maps empty input to null (clears the field)', () => {
    expect(coerceBatchValue(DEF('text'), '  ', false)).toBeNull()
    expect(coerceBatchValue(DEF('number'), '', false)).toBeNull()
  })
})

describe('batchValueIsValid', () => {
  it('rejects non-numeric input for number fields', () => {
    expect(batchValueIsValid(DEF('number'), 'abc')).toBe(false)
    expect(batchValueIsValid(DEF('number'), '4 score')).toBe(false)
  })
  it('rejects non-finite numbers (JSON.stringify nulls them into a silent clear)', () => {
    expect(batchValueIsValid(DEF('number'), '1e999')).toBe(false)
    expect(batchValueIsValid(DEF('number'), 'Infinity')).toBe(false)
    expect(batchValueIsValid(DEF('number'), '-Infinity')).toBe(false)
  })
  it('accepts numeric input, blank input (clear), and non-number kinds', () => {
    expect(batchValueIsValid(DEF('number'), ' 42 ')).toBe(true)
    expect(batchValueIsValid(DEF('number'), '')).toBe(true)
    expect(batchValueIsValid(DEF('number'), '  ')).toBe(true)
    expect(batchValueIsValid(DEF('text'), 'abc')).toBe(true)
  })
})

describe('hiddenFromPublicValue', () => {
  it('maps the BatchBar hide/show menu choice to the set_hidden_from_public value', () => {
    expect(hiddenFromPublicValue('hide_from_public')).toBe(true)
    expect(hiddenFromPublicValue('show_to_public')).toBe(false)
  })
})
