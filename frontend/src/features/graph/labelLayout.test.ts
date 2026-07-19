import { describe, expect, it } from 'vitest'
import { computeVisibleLabels } from './labelLayout'

// computeVisibleLabels now returns Map<string, 'below' | 'above'> instead of
// a Set<string> (the placement alongside membership) — these tests only
// care about which ids are visible, so they read the Map's key set. Tests
// that care about *placement* (below vs. above) call the Map directly.
const keysOf = (m: Map<string, unknown>) => new Set(m.keys())

describe('computeVisibleLabels', () => {
  // ADAPTED (behavior, not just shape): under the old below-only algorithm,
  // two same-position nodes could never both be visible, so this test's
  // premise was "the loser is hidden". Offset alternation gives the loser a
  // second placement (above) that a below-only box never collides with —
  // the below box's bottom edge and the above box's top edge exactly touch
  // at node.y, and `overlaps` is strict — so for exactly two same-position
  // candidates, both ALWAYS now fit (higher-priority one below, the other
  // above). What this test proves is updated accordingly: priority order
  // still decides who gets the primary (below) slot; the difference is the
  // loser now gets a real placement instead of being dropped. See the
  // 3-way test below for a genuine hide (needs a third overlapping
  // candidate, since two alone can no longer collide with each other).
  it('places the higher-degree label below and gives the lower-degree label the second (above) slot, when two nodes sit at the same position', () => {
    const nodes = [
      { id: 'low', x: 0, y: 0, degree: 2, labelWidth: 40 },
      { id: 'high', x: 0, y: 0, degree: 5, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1)
    expect(keysOf(visible)).toEqual(new Set(['low', 'high']))
    expect(visible.get('high')).toBe('below')
    expect(visible.get('low')).toBe('above')
  })

  it('shows both labels when the nodes are far enough apart to not collide', () => {
    const nodes = [
      { id: 'a', x: 0, y: 0, degree: 1, labelWidth: 40 },
      { id: 'b', x: 500, y: 0, degree: 1, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1)
    expect(keysOf(visible)).toEqual(new Set(['a', 'b']))
  })

  // ADAPTED (behavior, not just shape): same root cause as above — with only
  // two same-position candidates, both are now always visible, so the
  // "ascending id wins" determinism this test proves no longer shows up as
  // exclusion. It shows up as which one gets 'below' (the primary,
  // higher-priority slot) instead — asserted directly on the Map now.
  it('breaks equal-degree ties deterministically by ascending id (below slot), regardless of input order', () => {
    const overlapping = (order: string[]) =>
      order.map((id) => ({ id, x: 10, y: 10, degree: 3, labelWidth: 40 }))
    const expected = new Map([
      ['a', 'below'],
      ['b', 'above'],
    ])

    expect(computeVisibleLabels(overlapping(['b', 'a']), 1)).toEqual(expected)
    expect(computeVisibleLabels(overlapping(['a', 'b']), 1)).toEqual(expected)
  })

  // ADAPTED (behavior, not just shape): the original two nodes shared the
  // same y, and for any two same-y nodes the below/above boxes are mirror
  // images that only ever touch (never overlap) regardless of k — so 'b'
  // would fit above at ANY zoom, not just when zoomed in, and the test could
  // no longer demonstrate zoom-sensitivity. Giving 'b' a slightly different
  // y (still close/overlapping at k=1) restores a case where BOTH of its
  // placements collide with 'a' at k=1, and neither does at k=8 — see the
  // inline box math in the comments below.
  it('admits more labels once zoomed in, since the estimated box shrinks with 1/k', () => {
    const nodes = [
      { id: 'a', x: 0, y: 0, degree: 2, labelWidth: 40 },
      { id: 'b', x: 6, y: 4, degree: 1, labelWidth: 40 },
    ]
    // At k=1 (height 16, width 40): a's below box is y:[0,16], x:[-20,20].
    // b's below candidate is y:[4,20], x:[-14,26] — overlaps a's below.
    // b's above candidate is y:[-12,4], x:[-14,26] — ALSO overlaps a's below
    // (0 < 4, the touching-edge case only happens when both nodes share
    // node.y exactly). Both of b's placements collide, so it's hidden.
    expect(keysOf(computeVisibleLabels(nodes, 1))).toEqual(new Set(['a']))
    // At k=8 (height 2, width 5): a's below box is y:[0,2], x:[-2.5,2.5].
    // b's below candidate is y:[4,6], x:[3.5,8.5] — no overlap in either
    // axis, so it fits below directly. Both visible.
    expect(keysOf(computeVisibleLabels(nodes, 8))).toEqual(new Set(['a', 'b']))
  })

  it('returns an empty map for an empty node list', () => {
    expect(computeVisibleLabels([], 1)).toEqual(new Map())
  })
})

describe('computeVisibleLabels offset alternation (below/above)', () => {
  it('hides the third label once both the below and above boxes are taken, at the same position', () => {
    const nodes = [
      { id: 'third', x: 0, y: 0, degree: 1, labelWidth: 40 },
      { id: 'second', x: 0, y: 0, degree: 3, labelWidth: 40 },
      { id: 'first', x: 0, y: 0, degree: 5, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1)
    expect(keysOf(visible)).toEqual(new Set(['first', 'second']))
    expect(visible.get('first')).toBe('below')
    expect(visible.get('second')).toBe('above')
    expect(visible.has('third')).toBe(false)
  })

  it('is deterministic (membership and placement) regardless of input order, for a 3-way same-position collision', () => {
    // Equal degree — ascending-id tie-break decides who gets below/above/hidden.
    const nodes = (order: string[]) =>
      order.map((id) => ({ id, x: 0, y: 0, degree: 3, labelWidth: 40 }))

    const forward = computeVisibleLabels(nodes(['a', 'b', 'c']), 1)
    const reversed = computeVisibleLabels(nodes(['c', 'b', 'a']), 1)
    const shuffled = computeVisibleLabels(nodes(['b', 'c', 'a']), 1)

    expect(forward).toEqual(new Map([['a', 'below'], ['b', 'above']]))
    expect(reversed).toEqual(forward)
    expect(shuffled).toEqual(forward)
  })

  // Pins a documented caveat (see the doc comment on computeVisibleLabels):
  // offset alternation is NOT a strict superset of the old below-only
  // pass's visible set in every case. Here 'n2' is visible under the old
  // below-only algorithm (it has a clear below-slot — nothing else is near
  // it) but hidden under the new one, because 'n1' — a higher-priority,
  // non-forced candidate — claims an 'above' box that the old algorithm
  // never placed anything in, and that box happens to collide with both of
  // n2's own tries. Not a bug: each candidate's own two-try check is still
  // strictly more permissive than before; it's a global side effect of a
  // neighbor gaining a placement that didn't exist previously.
  it('can hide a node that the old below-only pass would have shown, via an unrelated neighbor\'s new above-box', () => {
    const nodes = [
      { id: 'n0', x: 14, y: 7, degree: 0, labelWidth: 40 },
      { id: 'n1', x: -6, y: -3, degree: 4, labelWidth: 40 },
      { id: 'n2', x: -20, y: -14, degree: 0, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1, new Set(['n0']))
    expect(keysOf(visible)).toEqual(new Set(['n0', 'n1']))
    expect(visible.get('n1')).toBe('above')
    expect(visible.has('n2')).toBe(false)
  })
})

describe('computeVisibleLabels with forcedIds', () => {
  // ADAPTED (behavior, not just shape): 'hi' used to be hidden outright by
  // the forced 'lo' reservation; with offset alternation it now gets the
  // above slot instead (the forced box only ever occupies below), so both
  // are visible — title and assertions updated to match.
  it('reserves a forced low-degree label\'s below-slot, bumping a same-position higher-degree neighbor to the above slot instead of hiding it', () => {
    const nodes = [
      { id: 'lo', x: 0, y: 0, degree: 1, labelWidth: 40 },
      { id: 'hi', x: 0, y: 0, degree: 10, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1, new Set(['lo']))
    // Without the reservation, degree-DESC ordering would put 'hi' below
    // instead — the forced reservation claims that slot first.
    expect(visible.get('lo')).toBe('below')
    expect(visible.get('hi')).toBe('above')
  })

  it('still admits a disjoint third node alongside a forced reservation', () => {
    const nodes = [
      { id: 'lo', x: 0, y: 0, degree: 1, labelWidth: 40 },
      { id: 'hi', x: 0, y: 0, degree: 10, labelWidth: 40 },
      { id: 'far', x: 1000, y: 0, degree: 1, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1, new Set(['lo']))
    expect(keysOf(visible)).toEqual(new Set(['lo', 'hi', 'far']))
  })

  it('shows every forced node even when two forced nodes overlap each other', () => {
    const nodes = [
      { id: 'a', x: 5, y: 5, degree: 1, labelWidth: 40 },
      { id: 'b', x: 5, y: 5, degree: 9, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1, new Set(['a', 'b']))
    expect(keysOf(visible)).toEqual(new Set(['a', 'b']))
  })

  it('is deterministic with forced ties, independent of input order', () => {
    const overlapping = (order: string[]) =>
      order.map((id) => ({ id, x: 0, y: 0, degree: 4, labelWidth: 40 }))
    const forced = new Set(['a', 'b'])

    expect(keysOf(computeVisibleLabels(overlapping(['b', 'a']), 1, forced))).toEqual(
      new Set(['a', 'b']),
    )
    expect(keysOf(computeVisibleLabels(overlapping(['a', 'b']), 1, forced))).toEqual(
      new Set(['a', 'b']),
    )
  })

  it('omitting forcedIds behaves exactly like the 2-arg form (no forced reservations)', () => {
    const nodes = [
      { id: 'low', x: 0, y: 0, degree: 2, labelWidth: 40 },
      { id: 'high', x: 0, y: 0, degree: 5, labelWidth: 40 },
    ]
    expect(computeVisibleLabels(nodes, 1, new Set())).toEqual(computeVisibleLabels(nodes, 1))
  })

  it('keeps forced nodes pinned below even when a same-position non-forced label would otherwise take that slot', () => {
    const nodes = [
      { id: 'forced', x: 0, y: 0, degree: 1, labelWidth: 40 },
      { id: 'other', x: 0, y: 0, degree: 20, labelWidth: 40 },
    ]
    const visible = computeVisibleLabels(nodes, 1, new Set(['forced']))
    // Forced reservations are unconditionally below (position fixed), never
    // bumped above by a higher-degree competitor.
    expect(visible.get('forced')).toBe('below')
    expect(visible.get('other')).toBe('above')
  })
})
