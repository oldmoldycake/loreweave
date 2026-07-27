/** The WORLD-space rendering layer: regions, paths and labels, drawn inside
 * MapCanvas's zoom-transformed div so they pan and scale with the art. Pins
 * stay in the screen-space HTML layer above, unscaled and clustered, exactly
 * as they were.
 *
 * Border-weighted fill (the default, spec decision 8) is colour concentrated in
 * a band just inside the boundary, fading to clear — the convention atlases and
 * Chronas use. Built as three progressively narrower strokes of the same path,
 * CLIPPED to that path so only their inner halves show, plus a thin solid
 * stroke on the boundary itself. Terrain underneath stays legible and four
 * overlapping regions stay distinguishable, which a flat translucent wash does
 * not manage. `flat` and `none` are available per group and per region.
 *
 * `vector-effect: non-scaling-stroke` everywhere, so a border keeps constant
 * SCREEN weight as you zoom — and so the band widths below are screen pixels,
 * not world units.
 *
 * pointer-events: none, deliberately. A band-filled region has no interior fill
 * to hit, and jsdom cannot hit-test SVG, so MapCanvas does hit-testing in JS
 * and gets front-to-back click cycling for free. */

import type { CanvasShape, Pt } from './mapData'
import { centroid, ptsToPath, ringsToPath } from './geometry'
import type { DrawKind } from './drawController'

export type DraftShape = { kind: DrawKind; pts: Pt[]; snap: Pt | null } | null

/** Widths/opacities lifted from the region-rendering mockup (card B). Screen
 * pixels, thanks to non-scaling-stroke. */
export const BAND_WIDTHS = [46, 22, 9] as const
export const BAND_OPACITIES = [0.13, 0.18, 0.3] as const

const OUTLINE_WIDTH = 3
const SELECTED_OUTLINE_WIDTH = 4.5
const DASH = '9 5'
const HANDLE_SIZE = 9
const DEFAULT_LABEL_SIZE = 15
const DEFAULT_FLAT_OPACITY = 0.34
/** No --color-success token exists in src/index.css, so the snap target carries
 * the literal rather than a var() that would resolve to nothing. */
const SNAP_COLOR = '#2b8a3e'

function anchorOf(shape: CanvasShape): Pt | null {
  if (shape.point !== null) return shape.point
  const outer = shape.rings[0]
  if (outer === undefined || outer.length === 0) return null
  return shape.kind === 'region' ? centroid(outer) : outer[Math.floor(outer.length / 2)]
}

export function FeatureLayer({
  width,
  height,
  shapes,
  selectedId,
  draft = null,
  idPrefix = 'lw',
  editable = false,
}: {
  width: number
  height: number
  shapes: CanvasShape[]
  selectedId: string | null
  draft?: DraftShape
  idPrefix?: string
  /** Vertex handles are an EDITING affordance. The public canvas selects
   * features too (clicking a region opens its card), so selection alone must
   * not summon editor chrome a visitor can't use. */
  editable?: boolean
}) {
  return (
    <svg
      data-testid="feature-layer"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="pointer-events-none absolute left-0 top-0 overflow-visible"
      aria-hidden
    >
      {shapes.map((shape) => {
        const selected = shape.id === selectedId
        const closed = shape.kind === 'region'
        const d = closed
          ? ringsToPath(shape.rings, width, height)
          : ptsToPath(shape.rings[0] ?? [], width, height)
        const anchor = anchorOf(shape)
        const clipId = `${idPrefix}-clip-${shape.id}`
        const arrowId = `${idPrefix}-arrow-${shape.id}`
        const showBands = closed && shape.fill === 'band' && d !== ''
        const showFlat = closed && shape.fill === 'flat' && d !== ''
        const labelX = anchor === null ? 0 : (anchor[0] + shape.labelOffset[0]) * width
        const labelY = anchor === null ? 0 : (anchor[1] + shape.labelOffset[1]) * height
        return (
          <g
            key={shape.id}
            data-feature-id={shape.id}
            data-kind={shape.kind}
            data-fill={shape.fill}
            data-selected={selected ? 'true' : undefined}
          >
            {showBands && (
              <>
                <defs>
                  <clipPath id={clipId}>
                    <path d={d} clipRule="evenodd" />
                  </clipPath>
                </defs>
                <g
                  data-band={shape.id}
                  clipPath={`url(#${clipId})`}
                  fill="none"
                  stroke={shape.color}
                >
                  {BAND_WIDTHS.map((bandWidth, i) => (
                    <path
                      key={bandWidth}
                      d={d}
                      strokeWidth={bandWidth}
                      opacity={BAND_OPACITIES[i]}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </g>
              </>
            )}
            {showFlat && (
              <path
                data-flat={shape.id}
                d={d}
                fill={shape.color}
                fillOpacity={shape.opacity ?? DEFAULT_FLAT_OPACITY}
                fillRule="evenodd"
                stroke="none"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {shape.kind !== 'label' && d !== '' && (
              <>
                {shape.arrow && (
                  <defs>
                    <marker
                      id={arrowId}
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M0 0 L10 5 L0 10 z" fill={shape.color} />
                    </marker>
                  </defs>
                )}
                <path
                  data-outline={shape.id}
                  d={d}
                  fill="none"
                  stroke={shape.color}
                  strokeWidth={
                    selected
                      ? SELECTED_OUTLINE_WIDTH
                      : ((shape.kind === 'path' ? shape.width : null) ?? OUTLINE_WIDTH)
                  }
                  strokeDasharray={shape.dashed ? DASH : undefined}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  markerEnd={shape.arrow ? `url(#${arrowId})` : undefined}
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )}
            {shape.showLabel && anchor !== null && shape.name !== '' && (
              <text
                data-shape-label={shape.id}
                x={labelX.toFixed(2)}
                y={labelY.toFixed(2)}
                transform={
                  shape.rotation !== 0
                    ? `rotate(${shape.rotation} ${labelX.toFixed(2)} ${labelY.toFixed(2)})`
                    : undefined
                }
                fill={shape.color}
                fontSize={shape.size ?? DEFAULT_LABEL_SIZE}
                fontStyle={shape.kind === 'region' ? 'italic' : undefined}
                letterSpacing={shape.kind === 'region' ? 2 : undefined}
                textAnchor="middle"
                className="select-none font-display"
              >
                {shape.name}
              </text>
            )}
            {selected &&
              editable &&
              shape.rings.flatMap((ring, ringIndex) =>
                ring.map((vertex, vertexIndex) => (
                  <rect
                    key={`${ringIndex}-${vertexIndex}`}
                    data-vertex-handle={shape.id}
                    x={(vertex[0] * width - HANDLE_SIZE / 2).toFixed(2)}
                    y={(vertex[1] * height - HANDLE_SIZE / 2).toFixed(2)}
                    width={HANDLE_SIZE}
                    height={HANDLE_SIZE}
                    fill="var(--color-surface)"
                    stroke={shape.color}
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                  />
                )),
              )}
          </g>
        )
      })}
      {draft !== null && draft.pts.length > 0 && (
        <g data-draft={draft.kind}>
          <path
            data-draft-path=""
            d={ptsToPath(draft.pts, width, height)}
            fill="none"
            stroke="var(--color-primary)"
            strokeWidth={2.5}
            strokeDasharray="6 4"
            vectorEffect="non-scaling-stroke"
          />
          {draft.pts.map((vertex, i) => (
            <rect
              key={i}
              data-draft-vertex=""
              x={(vertex[0] * width - HANDLE_SIZE / 2).toFixed(2)}
              y={(vertex[1] * height - HANDLE_SIZE / 2).toFixed(2)}
              width={HANDLE_SIZE}
              height={HANDLE_SIZE}
              fill="var(--color-surface)"
              stroke="var(--color-primary)"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {draft.snap !== null && (
            // The green magnet target, so it is obvious BEFORE the click which
            // neighbour vertex or edge the next point will borrow.
            <circle
              data-snap-indicator=""
              cx={(draft.snap[0] * width).toFixed(2)}
              cy={(draft.snap[1] * height).toFixed(2)}
              r={6}
              fill="none"
              stroke={SNAP_COLOR}
              strokeWidth={2.5}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </g>
      )}
    </svg>
  )
}
