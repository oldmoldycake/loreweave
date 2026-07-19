import { describe, expect, it } from 'vitest'
import { computeVisibleLabels } from './labelLayout'

describe('computeVisibleLabels', () => {
  it('keeps only the higher-degree label when two nodes sit at the same position', () => {
    const nodes = [
      { id: 'low', x: 0, y: 0, degree: 2, labelWidth: 40 },
      { id: 'high', x: 0, y: 0, degree: 5, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1)
    expect(visible).toEqual(new Set(['high']))
  })

  it('shows both labels when the nodes are far enough apart to not collide', () => {
    const nodes = [
      { id: 'a', x: 0, y: 0, degree: 1, labelWidth: 40 },
      { id: 'b', x: 500, y: 0, degree: 1, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1)
    expect(visible).toEqual(new Set(['a', 'b']))
  })

  it('breaks equal-degree ties deterministically by ascending id, regardless of input order', () => {
    const overlapping = (order: string[]) =>
      order.map((id) => ({ id, x: 10, y: 10, degree: 3, labelWidth: 40 }))

    expect(computeVisibleLabels(overlapping(['b', 'a']), 1)).toEqual(new Set(['a']))
    expect(computeVisibleLabels(overlapping(['a', 'b']), 1)).toEqual(new Set(['a']))
  })

  it('admits more labels once zoomed in, since the estimated box shrinks with 1/k', () => {
    const nodes = [
      { id: 'a', x: 0, y: 0, degree: 2, labelWidth: 40 },
      { id: 'b', x: 12, y: 0, degree: 1, labelWidth: 40 },
    ]
    // At k=1 the two ~40px-wide boxes centered 12 apart overlap heavily.
    expect(computeVisibleLabels(nodes, 1)).toEqual(new Set(['a']))
    // Zoomed in, the same world-space gap corresponds to a much smaller
    // on-screen box (width scales by 1/k), so both fit.
    expect(computeVisibleLabels(nodes, 8)).toEqual(new Set(['a', 'b']))
  })

  it('returns an empty set for an empty node list', () => {
    expect(computeVisibleLabels([], 1)).toEqual(new Set())
  })
})

describe('computeVisibleLabels with forcedIds', () => {
  it('reserves a forced low-degree label\'s box, so a same-position higher-degree neighbor loses the collision', () => {
    const nodes = [
      { id: 'lo', x: 0, y: 0, degree: 1, labelWidth: 40 },
      { id: 'hi', x: 0, y: 0, degree: 10, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1, new Set(['lo']))
    // Without the reservation, degree-DESC ordering would show 'hi' instead.
    expect(visible).toEqual(new Set(['lo']))
  })

  it('still admits a disjoint third node alongside a forced reservation', () => {
    const nodes = [
      { id: 'lo', x: 0, y: 0, degree: 1, labelWidth: 40 },
      { id: 'hi', x: 0, y: 0, degree: 10, labelWidth: 40 },
      { id: 'far', x: 1000, y: 0, degree: 1, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1, new Set(['lo']))
    expect(visible).toEqual(new Set(['lo', 'far']))
  })

  it('shows every forced node even when two forced nodes overlap each other', () => {
    const nodes = [
      { id: 'a', x: 5, y: 5, degree: 1, labelWidth: 40 },
      { id: 'b', x: 5, y: 5, degree: 9, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1, new Set(['a', 'b']))
    expect(visible).toEqual(new Set(['a', 'b']))
  })

  it('is deterministic with forced ties, independent of input order', () => {
    const overlapping = (order: string[]) =>
      order.map((id) => ({ id, x: 0, y: 0, degree: 4, labelWidth: 40 }))
    const forced = new Set(['a', 'b'])

    expect(computeVisibleLabels(overlapping(['b', 'a']), 1, forced)).toEqual(new Set(['a', 'b']))
    expect(computeVisibleLabels(overlapping(['a', 'b']), 1, forced)).toEqual(new Set(['a', 'b']))
  })

  it('omitting forcedIds behaves exactly like the 2-arg form (no forced reservations)', () => {
    const nodes = [
      { id: 'low', x: 0, y: 0, degree: 2, labelWidth: 40 },
      { id: 'high', x: 0, y: 0, degree: 5, labelWidth: 40 },
    ]
    expect(computeVisibleLabels(nodes, 1, new Set())).toEqual(computeVisibleLabels(nodes, 1))
  })
})
