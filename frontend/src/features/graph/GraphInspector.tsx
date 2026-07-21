import { Badge, Button, Card, IconButton, LinkButton } from '../../components/ui'
import { IconX } from '@tabler/icons-react'
import { resolveEntityHref, resolvePortraitUrl, type RenderNode } from './graphData'

export function GraphInspector({
  node,
  worldId,
  typeName,
  onClose,
  onExpand,
  onFocusHere,
  buildEntityHref,
  buildMediaUrl,
}: {
  node: RenderNode | null
  /** Only required by the private worldId-keyed fallbacks below — omit
   * when both buildEntityHref and buildMediaUrl are supplied (public
   * composition has no :worldId route param at all). */
  worldId?: string
  typeName: (entityTypeId: string) => string
  onClose(): void
  onExpand(id: string): void
  onFocusHere(id: string): void
  /** "Open entity" href override — public callers route to
   * `/p/{worldSlug}/e/{entitySlug}` instead of the private
   * `/worlds/{worldId}/entities/{entityId}` route. Defaults to the private
   * route (keyed by `worldId`/`node.id`) when omitted — and to no link at
   * all if `worldId` is also absent (see resolveEntityHref). */
  buildEntityHref?: (node: RenderNode) => string
  /** Portrait URL override — see GraphCanvas's identical prop. */
  buildMediaUrl?: (mediaId: string, thumbReady: boolean) => string
}) {
  if (!node) return null

  const portraitUrl = node.portraitMediaId
    ? resolvePortraitUrl(worldId, buildMediaUrl, node.portraitMediaId, node.portraitThumbReady)
    : null
  const entityHref = resolveEntityHref(worldId, buildEntityHref, node)

  const tieCount = node.degree
  const tieLabel = tieCount === 1 ? '1 tie' : `${tieCount} ties`

  return (
    <Card className="absolute top-16 right-4 w-80" padding="sm">
      <div className="flex flex-col gap-3">
        {/* Portrait and header */}
        <div className="flex gap-3 items-start">
          {portraitUrl ? (
            <img
              src={portraitUrl}
              alt={node.name}
              className="size-12 rounded-full shrink-0 object-cover border border-hairline"
            />
          ) : (
            <div
              className="size-12 rounded-full shrink-0 flex items-center justify-center font-display font-bold text-lg bg-surface border-2"
              style={{ borderColor: node.color, color: node.color }}
            >
              {node.name.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="flex-1 min-w-0">
            <h2 className="font-display font-semibold text-ink">{node.name}</h2>
            <div className="mt-1 flex items-center gap-2">
              <Badge color={node.color}>{typeName(node.entityTypeId)}</Badge>
            </div>
            <p className="mt-1 text-xs text-ink-muted">{tieLabel}</p>
          </div>
          <IconButton
            size="sm"
            label="Close inspector"
            icon={IconX}
            onClick={onClose}
          />
        </div>

        {/* Summary */}
        {node.summary && (
          <p className="text-sm text-ink-muted line-clamp-4">{node.summary}</p>
        )}

        {/* Actions */}
        <div className="flex flex-col gap-2">
          {entityHref && (
            <LinkButton
              to={entityHref}
              size="sm"
            >
              Open entity
            </LinkButton>
          )}
          {node.hasMore ? (
            <Button variant="ghost" size="sm" onClick={() => onExpand(node.id)}>
              Expand ties
            </Button>
          ) : (
            // Small worlds fit entirely on the canvas — say so instead of
            // presenting a permanently-dead button (looked broken in the wild).
            <p className="px-2.5 py-1.5 text-center text-xs text-ink-faint">
              All ties in view
            </p>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onFocusHere(node.id)}
          >
            Focus here
          </Button>
        </div>
      </div>
    </Card>
  )
}
