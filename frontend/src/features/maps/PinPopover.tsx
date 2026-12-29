import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Badge, Button, Card } from '../../components/ui'
import type { CanvasPin } from './mapData'

export function PinPopover({
  pin,
  typeName,
  dates = '',
  buildEntityHref,
  buildPortraitUrl,
  onOpenMap,
  editorSlot,
}: {
  pin: CanvasPin
  typeName: string | null
  /** When the pin is there, as text. Not the dates of its entity. */
  dates?: string
  /** Takes the whole pin: private surface routes by entity ID, public by slug. */
  buildEntityHref(pin: CanvasPin): string
  buildPortraitUrl?(mediaId: string): string
  onOpenMap(mapId: string): void
  editorSlot?: ReactNode
}) {
  return (
    <Card padding="sm" className="space-y-2 shadow-lg">
      {pin.kind === 'entity' && pin.entity ? (
        <>
          <div className="flex items-center gap-2">
            {pin.entity.portraitMediaId && pin.entity.portraitThumbReady && buildPortraitUrl ? (
              <img
                src={buildPortraitUrl(pin.entity.portraitMediaId)}
                alt={pin.entity.name}
                className="h-10 w-10 rounded-full object-cover"
              />
            ) : null}
            <div className="min-w-0">
              <p className="truncate font-semibold text-ink">{pin.entity.name}</p>
              {typeName && <Badge color={pin.color}>{typeName}</Badge>}
            </div>
          </div>
          {pin.entity.summary.trim() !== '' && (
            <p className="line-clamp-3 text-sm text-ink-muted">{pin.entity.summary}</p>
          )}
          <Link
            className="text-sm font-medium text-primary underline-offset-2 hover:underline"
            to={buildEntityHref(pin)}
          >
            Open entity
          </Link>
        </>
      ) : pin.kind === 'map' && pin.targetMapId ? (
        <>
          <p className="font-semibold text-ink">{pin.name}</p>
          <Button size="sm" onClick={() => onOpenMap(pin.targetMapId!)}>
            Open map
          </Button>
        </>
      ) : (
        <p className="font-semibold text-ink">{pin.name}</p>
      )}
      {dates !== '' && <p className="text-xs text-ink-muted">On this map {dates}</p>}
      {editorSlot}
    </Card>
  )
}
