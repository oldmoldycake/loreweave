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
 * Widths, dashes and handles are SCREEN pixels, divided by the zoom (`px`
 * below) so that a border keeps its weight as you zoom. `vector-effect:
 * non-scaling-stroke` can't do that here: it only undoes transforms inside the
 * SVG, and the zoom is a CSS transform on the div around it. Names are the
 * exception, they're part of the art and grow with it.
 *
 * pointer-events: none, deliberately. A band-filled region has no interior fill
 * to hit, and jsdom cannot hit-test SVG, so MapCanvas does hit-testing in JS
 * and gets front-to-back click cycling for free. */

import type { CanvasShape, Pt } from './mapData'
import { defaultTextSize, handleIndexes, ptsToPath, ringsToPath, shapeAnchor } from './geometry'
import type { DrawKind } from './drawController'

export type DraftShape = { kind: DrawKind; pts: Pt[]; snap: Pt | null } | null

/** Widths/opacities lifted from the region-rendering mockup (card B). Screen
 * pixels. */
export const BAND_WIDTHS = [46, 22, 9] as const
export const BAND_OPACITIES = [0.13, 0.18, 0.3] as const

const OUTLINE_WIDTH = 3
const SELECTED_EXTRA_WIDTH = 1.5
const DASH = [9, 5]
const HANDLE_SIZE = 9
const DEFAULT_FLAT_OPACITY = 0.34
/** No --color-success token exists in src/index.css, so the snap target carries
 * the literal rather than a var() that would resolve to nothing. */
const SNAP_COLOR = '#2b8a3e'

/** The outline that sets a name off from the map under it. Light around dark
 * letters and the other way round, whatever the theme: neither the map nor a
 * colour someone picked changes with it. The neutral colours do. */
function outlineFor(color: string): string {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color)
  if (hex === null) return 'var(--color-ground)'
  const [r, g, b] = hex.slice(1).map((part) => parseInt(part, 16))
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#14192b' : '#ffffff'
}

export function FeatureLayer({
  width,
  height,
  scale = 1,
  shapes,
  selectedId,
  draft = null,
  idPrefix = 'lw',
  editable = false,
}: {
  width: number
  height: number
  /** The zoom this is shown at. */
  scale?: number
  shapes: CanvasShape[]
  selectedId: string | null
  draft?: DraftShape
  idPrefix?: string
  /** Vertex handles are an EDITING affordance. The public canvas selects
   * features too (clicking a region opens its card), so selection alone must
   * not summon editor chrome a visitor can't use. */
  editable?: boolean
}) {
  const px = (screen: number) => Number((screen / scale).toFixed(3))
  const dash = (lengths: number[]) => lengths.map(px).join(' ')
  const handle = (corner: Pt) => ({
    x: (corner[0] * width - px(HANDLE_SIZE) / 2).toFixed(2),
    y: (corner[1] * height - px(HANDLE_SIZE) / 2).toFixed(2),
    width: px(HANDLE_SIZE),
    height: px(HANDLE_SIZE),
    fill: 'var(--color-surface)',
    strokeWidth: px(2),
  })
  const view = { width, height, scale }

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
        const anchor = shapeAnchor(shape, width, height)
        const clipId = `${idPrefix}-clip-${shape.id}`
        const arrowId = `${idPrefix}-arrow-${shape.id}`
        const showBands = closed && shape.fill === 'band' && d !== ''
        const showFlat = closed && shape.fill === 'flat' && d !== ''
        const labelX = anchor === null ? 0 : (anchor[0] + shape.labelOffset[0]) * width
        const textSize = shape.size ?? defaultTextSize(width, height)
        // A line's name sits in the middle of it, across the line.
        const labelY =
          anchor === null
            ? 0
            : (anchor[1] + shape.labelOffset[1]) * height + (shape.kind === 'path' ? textSize * 0.35 : 0)
        const lineWidth = (shape.kind === 'path' ? shape.width : null) ?? OUTLINE_WIDTH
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
                      strokeWidth={px(bandWidth)}
                      opacity={BAND_OPACITIES[i]}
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
                  strokeWidth={px(lineWidth + (selected ? SELECTED_EXTRA_WIDTH : 0))}
                  strokeDasharray={shape.dashed ? dash(DASH) : undefined}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  markerEnd={shape.arrow ? `url(#${arrowId})` : undefined}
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
                // An outline, behind the letters: names have to be readable on
                // top of whatever is drawn on the map.
                stroke={outlineFor(shape.color)}
                strokeWidth={Number((textSize * 0.2).toFixed(2))}
                strokeOpacity={0.8}
                strokeLinejoin="round"
                paintOrder="stroke"
                fontSize={textSize}
                fontStyle={shape.kind === 'region' ? 'italic' : undefined}
                letterSpacing={shape.kind === 'region' ? Number((textSize * 0.13).toFixed(2)) : undefined}
                textAnchor="middle"
                className="select-none font-display"
              >
                {shape.name}
              </text>
            )}
          </g>
        )
      })}
      {/* After every shape, or a neighbour's border would cover them. */}
      {editable &&
        shapes
          .filter((shape) => shape.id === selectedId)
          .flatMap((shape) =>
            shape.rings.flatMap((ring, ringIndex) =>
              handleIndexes(ring, view).map((vertexIndex) => (
                <rect
                  key={`${ringIndex}-${vertexIndex}`}
                  data-vertex-handle={shape.id}
                  {...handle(ring[vertexIndex])}
                  stroke={shape.color}
                />
              )),
            ),
          )}
      {draft !== null && (
        <g data-draft={draft.kind}>
          {draft.pts.length > 0 && (
            <path
              data-draft-path=""
              d={ptsToPath(draft.pts, width, height)}
              fill="none"
              stroke="var(--color-primary)"
              strokeWidth={px(2.5)}
              strokeDasharray={dash([6, 4])}
            />
          )}
          {draft.pts.length > 0 &&
            // The last corner too, however close: it's the one just placed.
            [...new Set([...handleIndexes(draft.pts, view), draft.pts.length - 1])].map((i) => (
              <rect
                key={i}
                data-draft-vertex=""
                {...handle(draft.pts[i])}
                stroke="var(--color-primary)"
              />
            ))}
          {draft.snap !== null && (
            // The green magnet target, so it is obvious BEFORE the click which
            // neighbour vertex or edge the next point will borrow.
            <circle
              data-snap-indicator=""
              cx={(draft.snap[0] * width).toFixed(2)}
              cy={(draft.snap[1] * height).toFixed(2)}
              r={px(6)}
              fill="none"
              stroke={SNAP_COLOR}
              strokeWidth={px(2.5)}
            />
          )}
        </g>
      )}
    </svg>
  )
}
