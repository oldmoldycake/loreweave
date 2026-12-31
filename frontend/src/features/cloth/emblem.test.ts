import { describe, expect, it } from 'vitest'
import { weaveEmblem } from './emblem'

const emblem = (id: string, typeKey = 'person', typeId = 'type-1') =>
  weaveEmblem({
    width: 120,
    height: 120,
    cw: 3,
    ch: 2,
    mood: 'ember',
    night: true,
    id,
    typeKey,
    typeId,
    color: '#4f46e5',
  })

const BUILT_IN = [
  'person',
  'place',
  'event',
  'organization',
  'magic_system',
  'item',
  'creature',
  'culture',
]

describe('weaveEmblem', () => {
  it('is the same every time for one entity', () =>
    expect(emblem('a').px).toEqual(emblem('a').px))

  it('differs between two entities of one type', () => {
    for (const key of BUILT_IN)
      expect(emblem('a', key).px).not.toEqual(emblem('b', key).px)
  })

  it('has its own motif for every built-in type', () => {
    const seen = new Set(BUILT_IN.map((key) => emblem('a', key).px.join()))
    expect(seen.size).toBe(BUILT_IN.length)
  })

  it('gives a type people made themselves one of four motifs, by the type', () => {
    const borrowed = ['event', 'item', 'magic_system', 'culture'].map((k) =>
      emblem('a', k).px.join(),
    )
    const made = Array.from({ length: 24 }, (_, i) =>
      emblem('a', 'starship', `type-${i}`).px.join(),
    )
    expect(made.every((picture) => borrowed.includes(picture))).toBe(true)
    expect(new Set(made).size).toBe(4)
    // A key that happens to name something every object has is still just a key.
    expect(borrowed).toContain(emblem('a', 'constructor').px.join())
  })

  it('weaves shapes far wider than high', () => {
    for (const [width, height] of [
      [640, 70],
      [64, 4],
    ])
      for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
        const picture = weaveEmblem({
          width,
          height,
          cw: 3,
          ch: 2,
          mood: 'sea',
          night: false,
          id,
          typeKey: 'place',
          typeId: 'type-1',
          color: '#10b981',
        })
        expect(picture.px).toHaveLength(picture.cols * picture.rows * 3)
      }
  })

  it('survives a box without a size', () => {
    for (const typeKey of BUILT_IN)
      expect(() =>
        weaveEmblem({
          width: 0,
          height: 0,
          cw: 3,
          ch: 2,
          mood: 'star',
          night: true,
          id: 'a',
          typeKey,
          typeId: 'type-1',
          color: '#10b981',
        }),
      ).not.toThrow()
  })

  it('has no threads to point at', () => {
    const { owner, cols, rows } = emblem('a')
    expect(owner).toHaveLength(cols * rows)
    expect(owner.every((o) => o === -1)).toBe(true)
  })
})
