import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconArrowDown, IconArrowUp, IconTrash } from '@tabler/icons-react'
import {
  deleteMediaMutation,
  listEntityMediaOptions,
  listEntityMediaQueryKey,
  updateMediaMutation,
  uploadEntityMediaMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { MediaOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  ConfirmDialog,
  ErrorText,
  FileInput,
  IconButton,
  Label,
  SectionRule,
  Select,
  Skeleton,
  SkeletonRows,
  useToast,
} from '../../components/ui'
import { mediaFileUrl, mediaThumbUrl } from './urls'

type UploadRole = 'portrait' | 'map' | 'gallery'

const UPLOAD_ROLE_ITEMS = [
  { value: 'gallery', label: 'gallery' },
  { value: 'portrait', label: 'portrait' },
  { value: 'map', label: 'map' },
]

const CONTROL_ROLE_ITEMS = [
  { value: 'portrait', label: 'portrait' },
  { value: 'map', label: 'map' },
  { value: 'gallery', label: 'gallery' },
]

export default function EntityMediaSection({
  worldId,
  entityId,
  canEdit,
}: {
  worldId: string
  entityId: string
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [role, setRole] = useState<UploadRole>('gallery')
  const [deleting, setDeleting] = useState<MediaOut | null>(null)
  const [showUpload, setShowUpload] = useState(false)

  const media = useQuery({
    ...listEntityMediaOptions({
      path: { world_id: worldId, entity_id: entityId },
    }),
    // Self-stopping poll: thumbnails arrive from the worker out-of-band.
    refetchInterval: (query) =>
      query.state.data?.some((m) => m.thumb_status === 'pending') ? 2000 : false,
  })
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listEntityMediaQueryKey({
        path: { world_id: worldId, entity_id: entityId },
      }),
    })
  const upload = useMutation({
    ...uploadEntityMediaMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Media uploaded')
    },
  })
  const patch = useMutation({ ...updateMediaMutation() })
  const remove = useMutation({
    ...deleteMediaMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Media deleted')
      setDeleting(null)
    },
  })
  const failed = [upload, patch, remove].find((m) => m.isError)

  const items = media.data ?? []
  const maps = items.filter((m) => m.media_role === 'map')
  const gallery = items.filter((m) => m.media_role !== 'map')

  // The two PATCHes are sequenced, not fired together: sharing one useMutation
  // meant isPending/isError reflected only the last to settle, so a failed
  // FIRST write showed no error and left the pair with the same sort_order.
  // Awaiting also keeps the half-applied order unobservable — one invalidate,
  // after both writes land.
  const swapOrder = async (a: MediaOut, b: MediaOut) => {
    try {
      await patch.mutateAsync({
        path: { world_id: worldId, media_id: a.id },
        body: { sort_order: b.sort_order },
      })
      await patch.mutateAsync({
        path: { world_id: worldId, media_id: b.id },
        body: { sort_order: a.sort_order },
      })
    } catch {
      // Mutation state already surfaces the error via the ErrorText chain.
    } finally {
      invalidate()
    }
  }

  const moveEarlier = (item: MediaOut, group: MediaOut[]) => {
    const index = group.findIndex((m) => m.id === item.id)
    if (index < 1) return
    void swapOrder(item, group[index - 1])
  }

  const moveLater = (item: MediaOut, group: MediaOut[]) => {
    const index = group.findIndex((m) => m.id === item.id)
    if (index === -1 || index >= group.length - 1) return
    void swapOrder(item, group[index + 1])
  }

  return (
    <div className="space-y-3">
      <SectionRule
        action={
          canEdit && !showUpload ? (
            <Button variant="ghost" onClick={() => setShowUpload(true)}>
              Add image
            </Button>
          ) : undefined
        }
      >
        Media
      </SectionRule>
      {media.isPending && <SkeletonRows count={2} />}
      {media.isSuccess && items.length === 0 && !canEdit && (
        <p className="text-sm text-ink-muted">No media to show.</p>
      )}
      {maps.map((m) => (
        <figure key={m.id} className="rounded border border-hairline bg-surface p-2">
          <img
            src={mediaFileUrl(worldId, m.id)}
            alt={m.filename}
            className="w-full rounded"
          />
          <figcaption className="mt-1 flex items-center gap-2 text-xs text-ink-muted">
            {m.filename} · map
            {canEdit && (
              <MediaControls
                item={m}
                onRole={(value) =>
                  patch.mutate(
                    {
                      path: { world_id: worldId, media_id: m.id },
                      body: { media_role: value },
                    },
                    { onSuccess: () => invalidate() },
                  )
                }
                onMoveEarlier={() => moveEarlier(m, maps)}
                onMoveLater={() => moveLater(m, maps)}
                onDelete={() => setDeleting(m)}
              />
            )}
          </figcaption>
        </figure>
      ))}
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
        {gallery.map((m) => (
          <figure key={m.id} className="space-y-1">
            {m.thumb_status === 'pending' ? (
              <div className="relative">
                <Skeleton className="aspect-square w-full" />
                <span className="sr-only">Processing thumbnail</span>
              </div>
            ) : (
              <a
                href={mediaFileUrl(worldId, m.id)}
                target="_blank"
                rel="noreferrer"
                aria-label={`open ${m.filename} full size`}
              >
                <img
                  // failed thumbs fall back to the (smaller-rendered) original
                  src={
                    m.thumb_status === 'ready'
                      ? mediaThumbUrl(worldId, m.id)
                      : mediaFileUrl(worldId, m.id)
                  }
                  alt={m.filename}
                  className="aspect-square w-full rounded object-cover"
                />
              </a>
            )}
            <figcaption className="flex items-center gap-1 text-xs text-ink-muted">
              <span className="truncate">
                {m.media_role === 'portrait' ? `${m.filename} · portrait` : m.filename}
              </span>
              {canEdit && (
                <MediaControls
                  item={m}
                  onRole={(value) =>
                    patch.mutate(
                      {
                        path: { world_id: worldId, media_id: m.id },
                        body: { media_role: value },
                      },
                      { onSuccess: () => invalidate() },
                    )
                  }
                  onMoveEarlier={() => moveEarlier(m, gallery)}
                  onMoveLater={() => moveLater(m, gallery)}
                  onDelete={() => setDeleting(m)}
                />
              )}
            </figcaption>
          </figure>
        ))}
      </div>
      {canEdit && showUpload && (
        <div className="flex flex-wrap items-end gap-2 rounded bg-ink/5 p-3">
          <div>
            <Label htmlFor="media-role">Upload as</Label>
            <Select
              size="sm"
              id="media-role"
              items={UPLOAD_ROLE_ITEMS}
              value={role}
              onValueChange={(v) => setRole(v as UploadRole)}
            />
          </div>
          <FileInput
            label="Upload image"
            accept="image/jpeg,image/png,image/webp,image/gif"
            disabled={upload.isPending}
            onFiles={([file]) => {
              upload.mutate({
                path: { world_id: worldId, entity_id: entityId },
                body: { file, media_role: role },
              })
            }}
          />
          {upload.isPending && (
            <span className="text-sm text-ink-faint">Uploading…</span>
          )}
        </div>
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={`Delete ${deleting?.filename ?? ''}?`}
        description="The file and its thumbnail will be removed."
        confirmLabel="Delete"
        danger
        busy={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate({ path: { world_id: worldId, media_id: deleting.id } })
        }
      />
      <ErrorText>
        {failed ? errorDetail(failed.error, 'Media operation failed') : null}
      </ErrorText>
    </div>
  )
}

function MediaControls({
  item,
  onRole,
  onMoveEarlier,
  onMoveLater,
  onDelete,
}: {
  item: MediaOut
  onRole: (role: UploadRole) => void
  onMoveEarlier: () => void
  onMoveLater: () => void
  onDelete: () => void
}) {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1">
      <Select
        size="sm"
        aria-label={`role ${item.filename}`}
        items={CONTROL_ROLE_ITEMS}
        value={item.media_role}
        onValueChange={(v) => onRole(v as UploadRole)}
      />
      <IconButton
        size="sm"
        label={`move ${item.filename} earlier`}
        icon={IconArrowUp}
        onClick={onMoveEarlier}
      />
      <IconButton
        size="sm"
        label={`move ${item.filename} later`}
        icon={IconArrowDown}
        onClick={onMoveLater}
      />
      <IconButton
        size="sm"
        label={`delete ${item.filename}`}
        icon={IconTrash}
        variant="ghost-danger"
        onClick={onDelete}
      />
    </span>
  )
}
