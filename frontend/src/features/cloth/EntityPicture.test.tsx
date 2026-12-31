import type { ComponentProps } from 'react'
import { fireEvent, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EntityTypeOut } from '../../api/generated/types.gen'
import { stubCanvas } from '../../test/canvas'
import { weaveEmblem } from './emblem'
import EntityPicture from './EntityPicture'

vi.mock('./emblem', async (original) => {
  const real = await original<typeof import('./emblem')>()
  return { ...real, weaveEmblem: vi.fn(real.weaveEmblem) }
})

const type: EntityTypeOut = {
  id: 't1',
  key: 'place',
  name: 'Place',
  icon: 'castle',
  color: '#10b981',
  is_builtin: true,
  sort_order: 0,
}
const entity = (portrait: string | null, id = 'e1') => ({
  id,
  entity_type_id: 't1',
  portrait_media_id: portrait,
})

function show(props: Partial<ComponentProps<typeof EntityPicture>> = {}) {
  let now = { worldId: 'w1', entity: entity(null), type, mood: 'ember' as const, ...props }
  const view = render(<EntityPicture {...now} />)
  return {
    ...view,
    img: () => view.container.querySelector('img'),
    canvas: () => view.container.querySelector('canvas'),
    change: (next: Partial<ComponentProps<typeof EntityPicture>>) => {
      now = { ...now, ...next }
      view.rerender(<EntityPicture {...now} />)
    },
  }
}

beforeEach(() => void vi.mocked(weaveEmblem).mockClear())

describe('EntityPicture', () => {
  it('shows the thumbnail of a portrait', () => {
    const { img, canvas } = show({ entity: entity('m1'), className: 'h-9 w-9' })
    expect(img()).toHaveAttribute('src', '/api/worlds/w1/media/m1/thumb')
    expect(img()).toHaveAttribute('alt', '') // the name always stands beside it
    expect(img()).toHaveClass('h-9', 'w-9')
    expect(canvas()).toBeNull()
  })

  it('shows a woven emblem without a portrait', () => {
    const { draws } = stubCanvas({ width: 36, height: 36 })
    const { img, canvas } = show({ className: 'h-9 w-9' })
    expect(img()).toBeNull()
    expect(canvas()).toHaveAttribute('aria-hidden', 'true')
    expect(canvas()).toHaveClass('h-9', 'w-9')
    expect(draws()).toBe(1)
    expect(vi.mocked(weaveEmblem).mock.lastCall![0]).toMatchObject({
      id: 'e1',
      typeKey: 'place',
      typeId: 't1',
      color: '#10b981',
    })
  })

  it('shows the emblem when the portrait fails, and tries the next portrait', () => {
    const { img, canvas, change } = show({ entity: entity('m1') })
    fireEvent.error(img()!)
    expect(img()).toBeNull()
    expect(canvas()).toBeInTheDocument()
    change({ entity: entity('m1') })
    expect(img()).toBeNull()
    change({ entity: entity('m2') })
    expect(img()).toHaveAttribute('src', '/api/worlds/w1/media/m2/thumb')
  })

  it('has an emblem for an entity whose type is not known yet', () => {
    const { draws } = stubCanvas({ width: 36, height: 36 })
    show({ type: undefined })
    expect(draws()).toBe(1)
  })

  it('draws the emblem once for each entity, mood and size', () => {
    const { draws, resize } = stubCanvas({ width: 36, height: 36 })
    const { change } = show()
    change({ entity: entity(null), type: { ...type }, className: 'rounded' })
    expect(draws()).toBe(1)
    change({ mood: 'sea' })
    expect(draws()).toBe(2)
    change({ entity: entity(null, 'e2') })
    expect(draws()).toBe(3)
    resize(72, 88)
    expect(draws()).toBe(4)
  })

  it('draws nothing without a size, and draws when it gets one', () => {
    const { draws, resize } = stubCanvas({ width: 0, height: 0 })
    show()
    expect(draws()).toBe(0)
    resize(36, 36)
    expect(draws()).toBe(1)
  })
})
