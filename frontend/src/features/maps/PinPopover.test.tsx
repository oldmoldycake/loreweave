import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { PinPopover } from './PinPopover'
import type { CanvasPin } from './mapData'

const entityPin: CanvasPin = {
  id: 'p1',
  x: 0,
  y: 0,
  name: 'Frodo',
  color: '#888',
  kind: 'entity',
  hidden: false,
  entity: {
    id: 'e1',
    slug: 'frodo',
    name: 'Frodo',
    summary: 'A hobbit of the Shire.',
    portraitMediaId: null,
    portraitThumbReady: false,
  },
  targetMapId: null,
}

describe('PinPopover', () => {
  it('entity pin: preview + open link', () => {
    render(
      <MemoryRouter>
        <PinPopover
          pin={entityPin}
          typeName="Person"
          buildEntityHref={(p) => `/worlds/w1/entities/${p.entity!.id}`}
          onOpenMap={() => {}}
        />
      </MemoryRouter>,
    )
    expect(screen.getByText('Frodo')).toBeInTheDocument()
    expect(screen.getByText('Person')).toBeInTheDocument()
    expect(screen.getByText('A hobbit of the Shire.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /open/i })).toHaveAttribute(
      'href',
      '/worlds/w1/entities/e1',
    )
  })

  it('map-link pin: open map button', () => {
    const onOpenMap = vi.fn()
    render(
      <MemoryRouter>
        <PinPopover
          pin={{ ...entityPin, kind: 'map', entity: null, targetMapId: 'm2', name: 'City' }}
          typeName={null}
          buildEntityHref={() => ''}
          onOpenMap={onOpenMap}
        />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /open map/i }))
    expect(onOpenMap).toHaveBeenCalledWith('m2')
  })

  it('label pin: renders the label only, no link or button', () => {
    render(
      <MemoryRouter>
        <PinPopover
          pin={{ ...entityPin, kind: 'label', entity: null, targetMapId: null, name: 'Old Forest' }}
          typeName={null}
          buildEntityHref={() => ''}
          onOpenMap={() => {}}
        />
      </MemoryRouter>,
    )
    expect(screen.getByText('Old Forest')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('entity pin with a ready thumbnail: renders the portrait via buildPortraitUrl', () => {
    render(
      <MemoryRouter>
        <PinPopover
          pin={{
            ...entityPin,
            entity: { ...entityPin.entity!, portraitMediaId: 'm7', portraitThumbReady: true },
          }}
          typeName="Person"
          buildEntityHref={() => '/x'}
          buildPortraitUrl={(id) => `/thumb/${id}`}
          onOpenMap={() => {}}
        />
      </MemoryRouter>,
    )
    expect(screen.getByAltText('Frodo')).toHaveAttribute('src', '/thumb/m7')
  })

  it('renders editorSlot under the body when supplied', () => {
    render(
      <MemoryRouter>
        <PinPopover
          pin={entityPin}
          typeName="Person"
          buildEntityHref={() => '/x'}
          onOpenMap={() => {}}
          editorSlot={<button type="button">Delete pin</button>}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: 'Delete pin' })).toBeInTheDocument()
  })
})
