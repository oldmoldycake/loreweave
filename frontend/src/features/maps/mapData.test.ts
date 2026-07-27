import { describe, expect, it } from 'vitest'
import {
  toCanvasModel,
  resolveColor,
  resolveFill,
  FREE_PIN_COLOR,
  MAP_PIN_COLOR,
  NEUTRAL_SHAPE_COLOR,
} from './mapData'

const types = new Map([['t1', { name: 'Nation', color: '#3e5ba9' }]])
const groups = new Map([['g1', { name: 'Political', color: '#c94f4f', fill: 'band' as const }]])

const entity = {
  id: 'e1',
  name: 'Valdric',
  slug: 'valdric',
  entity_type_id: 't1',
  summary: 'A nation',
  portrait_media_id: null,
  portrait_thumb_ready: false,
}

const RING = [
  [0, 0],
  [1, 0],
  [1, 1],
]

describe('toCanvasModel', () => {
  it('splits pins from shapes, keeping the wire order within each', () => {
    const { pins, shapes } = toCanvasModel(
      [
        {
          id: 'r1',
          kind: 'region',
          geometry: { rings: [RING] },
          style: {},
          group_id: 'g1',
          label: 'Valdric',
          entity: null,
          target_map: null,
        },
        {
          id: 'l1',
          kind: 'label',
          geometry: { x: 0.5, y: 0.5 },
          style: {},
          group_id: null,
          label: 'The Waste',
          entity: null,
          target_map: null,
        },
        {
          id: 'p1',
          kind: 'pin',
          geometry: { x: 0.2, y: 0.3 },
          style: {},
          group_id: null,
          label: null,
          entity,
          target_map: null,
        },
      ],
      types,
      groups,
    )
    expect(pins.map((p) => p.id)).toEqual(['p1'])
    expect(shapes.map((s) => s.id)).toEqual(['r1', 'l1'])
    expect(pins[0].x).toBe(0.2)
    expect(pins[0].y).toBe(0.3)
    expect(pins[0].color).toBe('#3e5ba9')
  })

  it('resolves colour style -> entity type -> group -> neutral', () => {
    const shape = (over: Record<string, unknown>) => ({
      id: 's',
      kind: 'region',
      geometry: { rings: [RING] },
      style: {},
      group_id: null,
      label: 'X',
      entity: null,
      target_map: null,
      ...over,
    })
    const colourOf = (over: Record<string, unknown>) =>
      toCanvasModel([shape(over)], types, groups).shapes[0].color
    expect(colourOf({ style: { color: '#111111' }, entity, group_id: 'g1' })).toBe('#111111')
    expect(colourOf({ entity, group_id: 'g1' })).toBe('#3e5ba9')
    expect(colourOf({ group_id: 'g1' })).toBe('#c94f4f')
    expect(colourOf({})).toBe(NEUTRAL_SHAPE_COLOR)
  })

  it('takes fill from the style, else the group, else band', () => {
    const region = (style: Record<string, unknown>, groupId: string | null) => ({
      id: 's',
      kind: 'region',
      geometry: { rings: [RING] },
      style,
      group_id: groupId,
      label: 'X',
      entity: null,
      target_map: null,
    })
    expect(toCanvasModel([region({ fill: 'none' }, 'g1')], types, groups).shapes[0].fill).toBe(
      'none',
    )
    expect(toCanvasModel([region({}, 'g1')], types, groups).shapes[0].fill).toBe('band')
    expect(toCanvasModel([region({}, null)], types, groups).shapes[0].fill).toBe('band')
  })

  it('serves the public wire shape too (target_map_id, no hidden flag)', () => {
    const { pins } = toCanvasModel(
      [
        {
          id: 'p1',
          kind: 'pin',
          geometry: { x: 0.1, y: 0.1 },
          style: {},
          group_id: null,
          label: null,
          entity: null,
          target_map_id: 'm2',
        },
      ],
      types,
      groups,
    )
    expect(pins[0].kind).toBe('map')
    expect(pins[0].targetMapId).toBe('m2')
    expect(pins[0].color).toBe(MAP_PIN_COLOR)
    expect(pins[0].hidden).toBe(false)
  })

  it('names a free pin by its label and falls back for an unnamed map link', () => {
    const { pins } = toCanvasModel(
      [
        {
          id: 'a',
          kind: 'pin',
          geometry: { x: 0, y: 0 },
          style: {},
          group_id: null,
          label: 'Dragon lair',
          entity: null,
          target_map: null,
        },
        {
          id: 'b',
          kind: 'pin',
          geometry: { x: 1, y: 1 },
          style: {},
          group_id: null,
          label: null,
          entity: null,
          target_map: null,
        },
      ],
      types,
      groups,
    )
    expect(pins[0].name).toBe('Dragon lair')
    expect(pins[0].color).toBe(FREE_PIN_COLOR)
    expect(pins[1].name).toBe('Map link')
  })
})

describe('resolveFill', () => {
  it('resolves fill as style -> group -> band', () => {
    expect(resolveFill({}, undefined)).toBe('band')
    expect(resolveFill({}, { name: 'P', color: null, fill: 'none' })).toBe('none')
    expect(resolveFill({ fill: 'flat' }, { name: 'P', color: null, fill: 'none' })).toBe('flat')
  })
})

describe('resolveColor', () => {
  it('resolves colour as style -> entity type -> group -> null', () => {
    expect(resolveColor({}, null, undefined)).toBeNull()
    expect(resolveColor({}, null, { name: 'P', color: '#123456', fill: 'band' })).toBe('#123456')
    expect(resolveColor({}, '#abcdef', { name: 'P', color: '#123456', fill: 'band' })).toBe(
      '#abcdef',
    )
    expect(resolveColor({ color: '#0f0f0f' }, '#abcdef', undefined)).toBe('#0f0f0f')
  })
})
