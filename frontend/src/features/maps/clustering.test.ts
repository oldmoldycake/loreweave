import { describe, expect, it } from 'vitest'
import { clusterPins } from './clustering'

const p = (id: string, sx: number, sy: number) => ({ id, sx, sy })

describe('clusterPins', () => {
  it('leaves sparse pins alone', () => {
    const { singles, clusters } = clusterPins([p('a', 0, 0), p('b', 500, 500)])
    expect(singles.map((s) => s.id)).toEqual(['a', 'b'])
    expect(clusters).toEqual([])
  })

  it('collapses >= minCluster pins sharing a cell into one chip at the centroid', () => {
    const { singles, clusters } = clusterPins(
      [p('a', 10, 10), p('b', 20, 20), p('c', 30, 30), p('d', 900, 900)],
      56,
      3,
    )
    expect(singles.map((s) => s.id)).toEqual(['d'])
    expect(clusters).toHaveLength(1)
    expect(clusters[0].count).toBe(3)
    expect(clusters[0].sx).toBeCloseTo(20)
    expect(clusters[0].sy).toBeCloseTo(20)
    expect(clusters[0].memberIds.sort()).toEqual(['a', 'b', 'c'])
  })

  it('keeps pairs below minCluster as singles', () => {
    const { singles, clusters } = clusterPins([p('a', 10, 10), p('b', 12, 12)], 56, 3)
    expect(singles).toHaveLength(2)
    expect(clusters).toEqual([])
  })
})
