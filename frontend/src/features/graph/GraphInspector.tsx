import { Badge, Button, Card, IconButton, LinkButton } from '../../components/ui'
import { IconX } from '@tabler/icons-react'
import { mediaFileUrl, mediaThumbUrl } from '../media/urls'
import type { RenderNode } from './graphData'

export function GraphInspector({
  node,
  worldId,
  typeName,
  onClose,
  onExpand,
  onFocusHere,
}: {
  node: RenderNode | null
  worldId: string
  typeName: (entityTypeId: string) => string
  onClose(): void
  onExpand(id: string): void
  onFocusHere(id: string): void
}) {
  if (!node) return null

  const portraitUrl = node.portraitMediaId
    ? node.portraitThumbReady
      ? mediaThumbUrl(worldId, node.portraitMediaId)
      : mediaFileUrl(worldId, node.portraitMediaId)
    : null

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
              className="size-12 rounded-full shrink-0 flex items-center justify-center font-display font-bold text-lg text-white border border-hairline"
              style={{ backgroundColor: node.color }}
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
          <LinkButton
            to={`/worlds/${worldId}/entities/${node.id}`}
            variant="ghost"
            size="sm"
          >
            Open entity
          </LinkButton>
          <Button
            variant="ghost"
            size="sm"
            disabled={!node.hasMore}
            onClick={() => onExpand(node.id)}
          >
            Expand ties
          </Button>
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
