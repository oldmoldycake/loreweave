import { describe, expect, it } from 'vitest'
import { toCanvasPins } from './mapData'

const types = new Map([['t1', { name: 'Person', color: '#8b5cf6' }]])

describe('toCanvasPins', () => {
  it('maps an entity pin: name from entity, color from its type', () => {
    const [pin] = toCanvasPins(
      [
        {
          id: 'p1', x: 0.25, y: 0.5, label: null, hidden_from_public: false,
          entity: {
            id: 'e1', name: 'Frodo', slug: 'frodo', entity_type_id: 't1',
            summary: 'A hobbit', portrait_media_id: null, portrait_thumb_ready: false,
          },
          target_map: null,
        },
      ],
      types,
    )
    expect(pin).toMatchObject({ id: 'p1', name: 'Frodo', kind: 'entity', color: '#8b5cf6' })
    expect(pin.entity?.slug).toBe('frodo')
  })

  it('label overrides entity name; free pins are kind label', () => {
    const pins = toCanvasPins(
      [
        { id: 'p2', x: 0, y: 0, label: 'Old mill', entity: null, target_map: null },
        { id: 'p3', x: 1, y: 1, label: null, entity: null, target_map: { id: 'm2', name: 'City' } },
      ],
      types,
    )
    expect(pins[0]).toMatchObject({ name: 'Old mill', kind: 'label' })
    expect(pins[1]).toMatchObject({ name: 'City', kind: 'map', targetMapId: 'm2' })
  })

  it('accepts the public shape (target_map_id, no hidden flag)', () => {
    const [pin] = toCanvasPins(
      [{ id: 'p4', x: 0.5, y: 0.5, label: null, entity: null, target_map_id: 'm9' }],
      types,
    )
    expect(pin).toMatchObject({ kind: 'map', targetMapId: 'm9', hidden: false })
  })
})
