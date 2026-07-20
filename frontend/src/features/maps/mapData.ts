/** Pin view-model adapter. Accepts both the private (MapPinOut: target_map
 * ref, hidden_from_public) and public (PublicMapPinOut: target_map_id, no
 * hidden flag) wire shapes so MapCanvas serves both surfaces — same
 * dual-surface pattern as the graph canvas. */

export type CanvasPin = {
  id: string
  x: number // normalized [0,1]
  y: number
  name: string
  color: string
  kind: 'entity' | 'map' | 'label'
  hidden: boolean
  entity: {
    id: string
    slug: string
    name: string
    summary: string
    portraitMediaId: string | null
    portraitThumbReady: boolean
  } | null
  targetMapId: string | null
}

type WirePin = {
  id: string
  x: number
  y: number
  label?: string | null
  hidden_from_public?: boolean
  entity?: {
    id: string
    name: string
    slug: string
    entity_type_id: string
    summary: string
    portrait_media_id?: string | null
    portrait_thumb_ready?: boolean
  } | null
  target_map?: { id: string; name: string } | null
  target_map_id?: string | null
}

export const FREE_PIN_COLOR = 'var(--color-ink-muted)'
export const MAP_PIN_COLOR = 'var(--color-primary)'

export function toCanvasPins(
  pins: WirePin[],
  typesById: Map<string, { name: string; color: string }>,
): CanvasPin[] {
  return pins.map((pin) => {
    const targetMapId = pin.target_map?.id ?? pin.target_map_id ?? null
    const kind: CanvasPin['kind'] = pin.entity ? 'entity' : targetMapId ? 'map' : 'label'
    const typeColor = pin.entity
      ? (typesById.get(pin.entity.entity_type_id)?.color ?? FREE_PIN_COLOR)
      : null
    return {
      id: pin.id,
      x: pin.x,
      y: pin.y,
      name: pin.label ?? pin.entity?.name ?? pin.target_map?.name ?? 'Map link',
      color: kind === 'entity' ? typeColor! : kind === 'map' ? MAP_PIN_COLOR : FREE_PIN_COLOR,
      kind,
      hidden: pin.hidden_from_public ?? false,
      entity: pin.entity
        ? {
            id: pin.entity.id,
            slug: pin.entity.slug,
            name: pin.entity.name,
            summary: pin.entity.summary,
            portraitMediaId: pin.entity.portrait_media_id ?? null,
            portraitThumbReady: pin.entity.portrait_thumb_ready ?? false,
          }
        : null,
      targetMapId,
    }
  })
}
