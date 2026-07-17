import { describe, expect, it } from 'vitest'
import type { CalendarDef } from '../calendars/engine'
import type { TimelineEntityItem } from '../../api/generated/types.gen'
import { groupByEra, mergeItems, sortKey, UNDATED_LABEL, type Zoom } from './timelineGroups'

const SIMPLE: CalendarDef = {
  anchor_day_offset: 0,
  epoch_weekday: 0,
  eras: [
    { id: 'be', position: 0, name: 'Before Epoch', abbreviation: 'BE',
      year_count: null, counts_backward: true },
    { id: 'ce', position: 1, name: 'Common Epoch', abbreviation: 'CE',
      year_count: null, counts_backward: false },
  ],
  months: Array.from({ length: 12 }, (_, i) => ({
    position: i, name: `Month ${i + 1}`, day_count: 31, is_intercalary: false,
  })),
  weekdays: ['Firstday', 'Secondday', 'Thirdday', 'Fourthday', 'Fifthday',
             'Sixthday', 'Seventhday'],
  leap_rules: [],
}

let seq = 0
function entity(
  era: string | null, y: number | null, m: number | null = null,
  d: number | null = null, name = `E${++seq}`,
): TimelineEntityItem {
  return {
    id: `id-${seq}`, name, slug: name.toLowerCase(), entity_type_id: 't1',
    summary: '', start_era_id: era, start_year: y, start_month: m, start_day: d,
    end_era_id: null, end_year: null, end_month: null, end_day: null,
  }
}

describe('sortKey / mergeItems', () => {
  it('orders backward-era years, the era boundary, partials and undated', () => {
    const undated = entity(null, null)
    const be5 = entity('be', 5)
    const be1 = entity('be', 1, 12, 31)
    const ce1 = entity('ce', 1, 1, 1)
    const ce1YearOnly = entity('ce', 1)
    const items = mergeItems([undated, ce1, be5, ce1YearOnly, be1], [], SIMPLE)
    expect(items.map((i) => (i.kind === 'entity' ? i.entity.name : ''))).toEqual([
      be5.name, be1.name, ce1YearOnly.name, ce1.name, undated.name,
    ]) // year-only CE 1 precedes CE 1-1-1: earliest-moment tie, less specific first
    expect(sortKey({ kind: 'entity', entity: undated }, SIMPLE)).toEqual([1, 0, 0, 0])
  })
})

describe('groupByEra', () => {
  const items = mergeItems(
    [
      entity('be', 3, null, null, 'Deep'),
      entity('ce', 512, 4, null, 'Founding'),
      entity('ce', 517, null, null, 'Feast'),
      entity('ce', 521, 4, 12, 'Siege'),
      entity(null, null, null, null, 'Someday'),
    ],
    [], SIMPLE,
  )
  const labels = (zoom: Zoom) => groupByEra(items, zoom, SIMPLE).map((g) => g.label)

  it('era zoom uses full era names', () => {
    expect(labels('era')).toEqual(['Before Epoch', 'Common Epoch', UNDATED_LABEL])
  })

  it('century and decade zoom use era-qualified spans', () => {
    expect(labels('century')).toEqual(['BE 0s', 'CE 500s', UNDATED_LABEL])
    expect(labels('decade')).toEqual(['BE 0s', 'CE 510s', 'CE 520s', UNDATED_LABEL])
  })

  it('year zoom uses era-qualified years', () => {
    expect(labels('year')).toEqual(['BE 3', 'CE 512', 'CE 517', 'CE 521', UNDATED_LABEL])
  })
})
