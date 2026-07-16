import { describe, expect, it } from 'vitest'
import type { TimelineEntityItem, TimelineRelationshipItem } from '../../api/generated/types.gen'
import { eraLabel, groupByEra, mergeItems } from './timelineGroups'

const entity = (name: string, y: number, m: number | null = null, d: number | null = null): TimelineEntityItem => ({
  id: `e-${name}`, name, slug: name.toLowerCase(), entity_type_id: 't-event', summary: '',
  start_year: y, start_month: m, start_day: d,
  end_year: null, end_month: null, end_day: null,
})

const rel = (label: string, y: number, m: number | null = null): TimelineRelationshipItem => ({
  id: `r-${label}`, type_key: label, label,
  source: { id: 's1', name: 'A', slug: 'a', entity_type_id: 't-person' },
  target: { id: 's2', name: 'B', slug: 'b', entity_type_id: 't-person' },
  note: '', start_year: y, start_month: m, start_day: null,
  end_year: null, end_month: null, end_day: null,
})

describe('eraLabel', () => {
  it('century / decade / year labels, negative-year safe', () => {
    expect(eraLabel(521, 'century')).toBe('500–599')
    expect(eraLabel(521, 'decade')).toBe('520s')
    expect(eraLabel(521, 'year')).toBe('Year 521')
    expect(eraLabel(0, 'century')).toBe('0–99')
    expect(eraLabel(-42, 'century')).toBe('-100–-1')
    expect(eraLabel(-42, 'decade')).toBe('-50s')
  })
})

describe('mergeItems', () => {
  it('interleaves relationships between entities by (year, month, day)', () => {
    const merged = mergeItems(
      [entity('Sundering', 0), entity('Siege', 521, 4)],
      [rel('married to', 517), rel('crowned', 521, 12)],
    )
    expect(
      merged.map((i) => (i.kind === 'entity' ? i.entity.name : i.rel.label)),
    ).toEqual(['Sundering', 'married to', 'Siege', 'crowned'])
  })

  it('month-less items precede month 1 within a year (matches backend seam)', () => {
    const merged = mergeItems([entity('Bare', 521), entity('January', 521, 1)], [])
    expect(merged.map((i) => (i.kind === 'entity' ? i.entity.name : ''))).toEqual([
      'Bare', 'January',
    ])
  })
})

describe('groupByEra', () => {
  it('buckets consecutive items under era headers', () => {
    const merged = mergeItems(
      [entity('Sundering', 0), entity('Coronation', 521), entity('Siege', 521, 4), entity('Gullwing', 538)],
      [],
    )
    expect(groupByEra(merged, 'century').map((g) => [g.label, g.items.length])).toEqual([
      ['0–99', 1],
      ['500–599', 3],
    ])
    expect(groupByEra(merged, 'decade').map((g) => g.label)).toEqual(['0s', '520s', '530s'])
    expect(groupByEra(merged, 'year').map((g) => g.label)).toEqual([
      'Year 0', 'Year 521', 'Year 538',
    ])
  })
})
