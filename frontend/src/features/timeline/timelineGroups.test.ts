import { describe, expect, it } from 'vitest'
import type { CalendarDef } from '../calendars/engine'
import type { TimelineEntityItem, TimelineRelationshipItem } from '../../api/generated/types.gen'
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

// Two adjacent, non-backward eras sharing the same name AND abbreviation —
// era identity (id) is the only thing that distinguishes them; the data
// model gives eras no uniqueness constraint on name/abbreviation.
const DUPLICATE_ERA_NAMES: CalendarDef = {
  anchor_day_offset: 0,
  epoch_weekday: 0,
  eras: [
    { id: 'era-a', position: 0, name: 'The Interregnum', abbreviation: 'XX',
      year_count: 500, counts_backward: false },
    { id: 'era-b', position: 1, name: 'The Interregnum', abbreviation: 'XX',
      year_count: null, counts_backward: false },
  ],
  months: SIMPLE.months,
  weekdays: SIMPLE.weekdays,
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

function relationship(
  era: string | null, y: number | null, m: number | null = null,
  d: number | null = null, label = `R${++seq}`,
): TimelineRelationshipItem {
  return {
    id: `rid-${++seq}`, type_key: 'rel', label,
    source: { id: 's', name: 'Source', slug: 's', entity_type_id: 't1' },
    target: { id: 't', name: 'Target', slug: 't', entity_type_id: 't1' },
    note: '', start_era_id: era, start_year: y, start_month: m, start_day: d,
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

  it('lists dates the calendar does not have, or not yet, with the undated ones', () => {
    for (const unknown of [entity('gone', 5), entity('ce', 5, 14)])
      expect(sortKey({ kind: 'entity', entity: unknown }, SIMPLE)).toEqual([1, 0, 0, 0])
  })

  it('interleaves entities and relationships in world-day order, entity-first on exact ties', () => {
    // Input order deliberately does NOT match chronological order within
    // either list, so a pass here can't be explained by "each list was
    // already sorted" — the merge has to interleave across types.
    const e5 = entity('ce', 5, null, null, 'E5')
    const e1 = entity('ce', 1, null, null, 'E1')
    const eTie = entity('ce', 10, null, null, 'ETie')
    const r3 = relationship('ce', 3, null, null, 'R3')
    const r8 = relationship('ce', 8, null, null, 'R8')
    const rTie = relationship('ce', 10, null, null, 'RTie') // full tie vs eTie

    const items = mergeItems([e5, e1, eTie], [r3, r8, rTie], SIMPLE)

    expect(
      items.map((i) => (i.kind === 'entity' ? `E:${i.entity.name}` : `R:${i.rel.label}`)),
    ).toEqual([
      'E:E1', 'R:R3', 'E:E5', 'R:R8',
      // documented contract: sortKey ties are broken by input order, and
      // mergeItems places all entities ahead of all relationships before
      // sorting — so on a full-date tie the entity comes first.
      'E:ETie', 'R:RTie',
    ])
  })
})

describe('groupByEra merges by era identity, not label', () => {
  // Same era NAME and ABBREVIATION on two distinct, adjacent eras. Nothing
  // in the data model prevents this; groupByEra must not merge across the
  // real era boundary just because the rendered label happens to match.
  it('keeps eras with identical names as separate groups at era zoom', () => {
    const items = mergeItems(
      [entity('era-a', 500, null, null, 'Alpha'), entity('era-b', 550, null, null, 'Beta')],
      [], DUPLICATE_ERA_NAMES,
    )
    const groups = groupByEra(items, 'era', DUPLICATE_ERA_NAMES)
    expect(groups.map((g) => g.label)).toEqual(['The Interregnum', 'The Interregnum'])
    expect(groups.map((g) => g.items.length)).toEqual([1, 1])
  })

  it('keeps eras with identical bucket labels separate at century zoom', () => {
    // era-a year 500 -> "XX 500s"; era-b year 550 -> "XX 500s" too (same
    // label, different era) — must still be two groups, one item each.
    const items = mergeItems(
      [entity('era-a', 500, null, null, 'Alpha'), entity('era-b', 550, null, null, 'Beta')],
      [], DUPLICATE_ERA_NAMES,
    )
    const groups = groupByEra(items, 'century', DUPLICATE_ERA_NAMES)
    expect(groups.map((g) => g.label)).toEqual(['XX 500s', 'XX 500s'])
    expect(groups.map((g) => g.items.length)).toEqual([1, 1])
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
