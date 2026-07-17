import { describe, expect, it } from 'vitest'
import type { RelationshipOut, RelationshipTypeOut } from '../../api/generated/types.gen'
import { fmtDateRange, labelOptions, otherEnd, relationshipLabel } from './labels'

const bornIn: RelationshipTypeOut = {
  id: 'rt-born', key: 'born-in', forward_label: 'born in',
  inverse_label: 'birthplace of', is_directional: true, is_symmetric: false,
  is_builtin: true, sort_order: 3,
}
const allyOf: RelationshipTypeOut = {
  id: 'rt-ally', key: 'ally-of', forward_label: 'ally of',
  inverse_label: 'ally of', is_directional: false, is_symmetric: true,
  is_builtin: true, sort_order: 8,
}

const rel = (source: string, target: string, typeId: string): RelationshipOut => ({
  id: `${source}-${target}`, relationship_type_id: typeId,
  source: { id: source, name: source, slug: source, entity_type_id: 't' },
  target: { id: target, name: target, slug: target, entity_type_id: 't' },
  start_year: null, start_month: null, start_day: null,
  end_year: null, end_month: null, end_day: null,
  start_era_id: null, end_era_id: null,
  note: '', weight: null, tags: [],
  created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
})

describe('labelOptions', () => {
  it('offers both directions for directional types, one for symmetric', () => {
    const opts = labelOptions([bornIn, allyOf])
    expect(opts).toEqual([
      { typeId: 'rt-born', inverse: false, label: 'born in' },
      { typeId: 'rt-born', inverse: true, label: 'birthplace of' },
      { typeId: 'rt-ally', inverse: false, label: 'ally of' },
    ])
  })
})

describe('relationshipLabel', () => {
  const typesById = new Map([[bornIn.id, bornIn], [allyOf.id, allyOf]])
  it('reads forward from the source, inverse from the target', () => {
    const r = rel('frodo', 'shire', 'rt-born')
    expect(relationshipLabel(r, typesById, 'frodo')).toBe('born in')
    expect(relationshipLabel(r, typesById, 'shire')).toBe('birthplace of')
  })
  it('always reads forward for symmetric types', () => {
    const r = rel('frodo', 'sam', 'rt-ally')
    expect(relationshipLabel(r, typesById, 'frodo')).toBe('ally of')
    expect(relationshipLabel(r, typesById, 'sam')).toBe('ally of')
  })
})

describe('otherEnd', () => {
  it('returns the endpoint that is not the viewed entity', () => {
    const r = rel('frodo', 'shire', 'rt-born')
    expect(otherEnd(r, 'frodo').name).toBe('shire')
    expect(otherEnd(r, 'shire').name).toBe('frodo')
  })
})

describe('fmtDateRange', () => {
  it('formats partial dates', () => {
    expect(fmtDateRange({ ...rel('a', 'b', 'rt-born'), start_year: 2968 })).toBe('from 2968')
    expect(
      fmtDateRange({
        ...rel('a', 'b', 'rt-born'),
        start_year: 3018, start_month: 9, start_day: 23, end_year: 3019,
      }),
    ).toBe('3018-9-23 – 3019')
    expect(fmtDateRange(rel('a', 'b', 'rt-born'))).toBe('')
  })
})
