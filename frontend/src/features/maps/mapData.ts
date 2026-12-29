/** Feature view-model adapter. Accepts both the private (MapFeatureOut:
 * target_map ref, hidden_from_public) and public (PublicMapFeatureOut:
 * target_map_id, no hidden flag) wire shapes so both surfaces share one
 * canvas — the same dual-surface pattern as the graph canvas.
 *
 * One list in, two out: pins render in the SCREEN-space HTML layer (never
 * scaling with zoom) and regions/paths/labels in the WORLD-space SVG layer
 * inside the zoom transform. The backend already returns features in derived
 * z-order, so this preserves wire order within each bucket rather than
 * re-deriving it. */

export type Pt = [number, number]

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

export type CanvasShape = {
  id: string
  kind: 'region' | 'path' | 'label'
  name: string
  color: string
  /** Region rendering: colour banded just inside the border (default), a flat
   * wash, or outline only. Style overrides the group; the group overrides the
   * 'band' default (spec decision 8). */
  fill: 'band' | 'flat' | 'none'
  dashed: boolean
  opacity: number | null
  width: number | null
  arrow: boolean
  size: number | null
  rotation: number
  showLabel: boolean
  labelOffset: Pt
  /** Region rings (outer first, later rings are holes); paths carry one entry. */
  rings: Pt[][]
  /** label features and the label anchor of a region/path. */
  point: Pt | null
  groupId: string | null
  hidden: boolean
  entityId: string | null
  targetMapId: string | null
}

type WireFeature = {
  id: string
  kind: string
  geometry: Record<string, unknown>
  style?: Record<string, unknown> | null
  group_id?: string | null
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

export type GroupInfo = { name: string; color: string | null; fill: 'band' | 'flat' | 'none' }

/** What a new feature is called until it gets a name: the API wants a name, an
 * entity or a linked map from the start. */
export const DRAFT_LABELS = {
  region: 'New region',
  path: 'New line',
  pin: 'New pin',
  label: 'New text',
} as const

export function isDraftLabel(label: string): boolean {
  return (Object.values(DRAFT_LABELS) as string[]).includes(label)
}

export const FREE_PIN_COLOR = 'var(--color-ink-muted)'
export const MAP_PIN_COLOR = 'var(--color-primary)'
export const NEUTRAL_SHAPE_COLOR = 'var(--color-ink-muted)'

function asPt(value: unknown): Pt {
  const pair = Array.isArray(value) ? value : []
  return [Number(pair[0]) || 0, Number(pair[1]) || 0]
}

function asRings(geometry: Record<string, unknown>, kind: string): Pt[][] {
  if (kind === 'region')
    return ((geometry.rings as unknown[]) ?? []).map((r) => (r as unknown[]).map(asPt))
  if (kind === 'path') return [((geometry.pts as unknown[]) ?? []).map(asPt)]
  return []
}

function asPoint(geometry: Record<string, unknown>): Pt | null {
  const { x, y } = geometry as { x?: number; y?: number }
  return typeof x === 'number' && typeof y === 'number' ? [x, y] : null
}

/** Region fill: the feature's own style, then its group's default, then 'band'
 * (spec decision 8). Exported because the inspector must open on the value the
 * canvas is actually painting — a form seeded from the bare default shows the
 * wrong answer for every grouped feature, and then diffs against it. */
export function resolveFill(
  style: Record<string, unknown>,
  group?: GroupInfo,
): CanvasShape['fill'] {
  return (style.fill as CanvasShape['fill'] | undefined) ?? group?.fill ?? 'band'
}

/** Colour: the feature's own style, then its entity type's colour, then the
 * group's. Null means "nothing concrete resolved" — the canvas substitutes the
 * neutral token, the inspector substitutes a picker default. */
export function resolveColor(
  style: Record<string, unknown>,
  typeColor: string | null,
  group?: GroupInfo,
): string | null {
  return (style.color as string | undefined) ?? typeColor ?? group?.color ?? null
}

export function toCanvasModel(
  features: WireFeature[],
  typesById: Map<string, { name: string; color: string }>,
  groupsById: Map<string, GroupInfo>,
): { pins: CanvasPin[]; shapes: CanvasShape[] } {
  const pins: CanvasPin[] = []
  const shapes: CanvasShape[] = []
  for (const feature of features) {
    const targetMapId = feature.target_map?.id ?? feature.target_map_id ?? null
    const group = feature.group_id ? groupsById.get(feature.group_id) : undefined
    const style = feature.style ?? {}
    // style.color -> entity's type colour -> group colour -> neutral token.
    const typeColor = feature.entity
      ? (typesById.get(feature.entity.entity_type_id)?.color ?? null)
      : null
    const name = feature.label ?? feature.entity?.name ?? feature.target_map?.name ?? 'Map link'

    if (feature.kind === 'pin') {
      const kind: CanvasPin['kind'] = feature.entity ? 'entity' : targetMapId ? 'map' : 'label'
      const point = asPoint(feature.geometry) ?? [0, 0]
      pins.push({
        id: feature.id,
        x: point[0],
        y: point[1],
        name,
        color:
          kind === 'entity'
            ? (typeColor ?? FREE_PIN_COLOR)
            : kind === 'map'
              ? MAP_PIN_COLOR
              : FREE_PIN_COLOR,
        kind,
        hidden: feature.hidden_from_public ?? false,
        entity: feature.entity
          ? {
              id: feature.entity.id,
              slug: feature.entity.slug,
              name: feature.entity.name,
              summary: feature.entity.summary,
              portraitMediaId: feature.entity.portrait_media_id ?? null,
              portraitThumbReady: feature.entity.portrait_thumb_ready ?? false,
            }
          : null,
        targetMapId,
      })
      continue
    }
    shapes.push({
      id: feature.id,
      kind: feature.kind as CanvasShape['kind'],
      name,
      color: resolveColor(style, typeColor, group) ?? NEUTRAL_SHAPE_COLOR,
      fill: resolveFill(style, group),
      dashed: style.stroke === 'dashed' || style.dash === true,
      opacity: typeof style.opacity === 'number' ? style.opacity : null,
      width: typeof style.width === 'number' ? style.width : null,
      arrow: style.arrow === true,
      size: typeof style.size === 'number' ? style.size : null,
      rotation: typeof style.rotation === 'number' ? style.rotation : 0,
      showLabel: style.showLabel !== false,
      labelOffset: style.labelOffset ? asPt(style.labelOffset) : [0, 0],
      rings: asRings(feature.geometry, feature.kind),
      point: asPoint(feature.geometry),
      groupId: feature.group_id ?? null,
      hidden: feature.hidden_from_public ?? false,
      entityId: feature.entity?.id ?? null,
      targetMapId,
    })
  }
  return { pins, shapes }
}
